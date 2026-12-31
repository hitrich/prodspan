import { createHash } from "node:crypto";
import { computeBuildVsDistributionSplit } from "./launch";

export const PAIN_SOURCES = [
  "github_pain_issue",
  "community_pain_thread",
  "incumbent_pricing_backlash",
  "marketplace_low_star",
  "human_ops_glue_job",
  "platform_inflection_catalyst",
  "manual_pain_drop",
] as const;
export type PainSourceKind = (typeof PAIN_SOURCES)[number];
export const HELMER_POWER_TYPES = [
  "scale_economies",
  "network_economies",
  "counter_positioning",
  "switching_costs",
  "branding",
  "cornered_resource",
  "process_power",
] as const;
export type HelmerPowerType = (typeof HELMER_POWER_TYPES)[number];

export const MARKET_OPPORTUNITY_STATUSES = [
  "mined",
  "shortlisted",
  "rejected_generic",
  "promoted_to_bet",
  "archived",
] as const;
export type MarketOpportunityStatus = (typeof MARKET_OPPORTUNITY_STATUSES)[number];

export const CEILING_DIAGNOSES = [
  "venture_scale_unicorn",
  "profitable_cash_cow",
  "indie_trap_capped",
] as const;
export type CeilingDiagnosis = (typeof CEILING_DIAGNOSES)[number];

export interface MarketPainCitation {
  readonly citationId: string;
  readonly manual?: boolean;
  readonly additionalExcerpts?: readonly string[];
  readonly sourceKind: PainSourceKind;
  readonly canonicalOriginKey: string;
  readonly sourceDomain: string;
  readonly sourceUrl: string;
  readonly contentSha256: string;
  readonly excerptRedacted: string;
  readonly engagementCount: number;
  readonly observedAt: string;
  readonly trustZone: "untrusted_external_data";
}

export interface UnicornCandidateInput {
  readonly title: string;
  readonly category: string;
  readonly problemStatement: string;
  readonly proposedSolution: string;
  readonly whyNowCatalyst: string;
  readonly catalystDate?: string;
  readonly whyNowHasDatedStructuralEvent: boolean;
  readonly asymmetricWedge: string;
  readonly incumbentCannibalizationProof: string;
  readonly helmerPowerType: HelmerPowerType | null;
  readonly greenwaldBarrier:
    | "supply_side_cost_advantage"
    | "demand_side_captivity"
    | "economies_of_scale"
    | "regulatory_or_platform_lock"
    | "none";
  readonly buyerBudgetLine: string;
  readonly estimatedAcvUsd: number;
  readonly addressableAccountsCount: number;
  readonly expansionMultiplierNrr: number;
  readonly grossMarginEstimatePct: number;
  readonly painCitations: readonly MarketPainCitation[];
  readonly categorySaturationLevel: "blue_ocean" | "fragmented_legacy" | "crowded_vc" | "hyper_commoditized";
  readonly requiresEnterpriseFieldSalesForFirst100: boolean;
  readonly hasOrganicVisualOrShareableOutput: boolean;
  readonly hasReachableNicheCommunities: boolean;
  readonly estimatedCacPaybackMonths: number;
  readonly singlePlatformDependencyRisk: boolean;
}

export interface RadarFinding {
  sourceKind: PainSourceKind;
  sourceUrl: string;
  text: string;
  observedAt: string;
  engagementCount?: number;
  reactions?: number;
  workaroundComments?: number;
  state?: string;
  commenters?: number;
  ageDays?: number;
  priceDeltaPct?: number;
  rating?: number;
  reviews?: number;
  costReduction?: number;
  deadlineMonths?: number;
  manual?: boolean;
}

// Apply the same thresholds to authorized files and to live API results.
// A manual source is explicitly attributed to the person who supplied it.
export function isRelevantPain(item: RadarFinding) {
  const t = item.text.trim();
  if (t.length < 12) return false;
  switch (item.sourceKind) {
    case "github_pain_issue":
      return (
        ["open", "wontfix"].includes(item.state || "") &&
        (item.ageDays ?? 0) >= 60 &&
        ((item.reactions ?? 0) >= 50 || (item.workaroundComments ?? 0) >= 25)
      );
    case "community_pain_thread":
      return (
        ((item.engagementCount ?? 0) >= 20 || (item.commenters ?? 0) >= 15) &&
        /switched away from|would pay for|anyone built|pricing is insane|manual spreadsheet|hate using|alternative to|why did you switch|willing to pay/i.test(
          t,
        )
      );
    case "incumbent_pricing_backlash":
      return (
        (item.priceDeltaPct ?? 0) >= 20 ||
        /(?:remove|end|drop|retire)\w* (?:the )?free (?:tier|plan)|(?:new|introduc\w*) (?:per[- ]seat|seat tax)|(?:sso|api|audit logs?|usage export).{0,50}enterprise[- ](?:only|tier|plan)/i.test(
          t,
        )
      );
    case "marketplace_low_star":
      return (
        [1, 2].includes(item.rating ?? 0) &&
        (item.reviews ?? 0) >= 500 &&
        t.split(/\s+/).length >= 12 &&
        /crash|missing|broken|charg(?:e|ing)|bill(?:ing|ed)|refund|lost|export|fail|slow|unusable|unreliab|sync|stop(?:s|ped)|can't|cannot|doesn.t work/i.test(
          t,
        )
      );
    case "human_ops_glue_job":
      return (
        /reconcil|copy from|weekly excel|manual qa|coordinate between|chasing vendors|pdf extraction|audit spreadsheet|manual(?:ly)? .{0,20}(excel|spreadsheet)/i.test(
          t,
        ) && /(?:\$|USD\s*)\s*\d{2,3}(?:[.,]?\d{3}|k)\b/i.test(t)
      );
    case "platform_inflection_catalyst":
      return (
        (item.costReduction ?? 0) >= 5 ||
        ((item.deadlineMonths ?? 0) >= 3 && (item.deadlineMonths ?? 0) <= 12) ||
        /\b(?:new|open(?:ed|ing)?|launch(?:ed|ing)?|public|released)\b.{0,40}\b(?:apis?|sdk|mcp|webgpu)\b|\b(?:sunset|deprecat|discontinu)\w*\b/i.test(
          t,
        )
      );
    case "manual_pain_drop":
      return !!item.manual;
  }
}

const digest = (s: string) => createHash("sha256").update(s).digest("hex");

// Collapse tracking parameters, mirrors and comment-level URLs before hashing.
// An origin reported through two different collectors is still one observation.
function originOf(url: URL) {
  let host = url.hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  let path = decodeURIComponent(url.pathname).toLowerCase().replace(/\/+$/, "").replace(/\/+/g, "/");
  if (host === "api.github.com") {
    host = "github.com";
    path = path.replace(/^\/repos\//, "/");
  }
  if (host === "github.com") path = path.split("/").slice(0, 3).join("/");
  if (host === "reddit.com" || host.endsWith(".reddit.com")) {
    host = "reddit.com";
    const post = path.match(/\/comments\/([a-z0-9]+)/)?.[1];
    if (post) path = "/comments/" + post;
  }
  if (host === "news.ycombinator.com" && url.searchParams.get("id"))
    path = "/item/" + url.searchParams.get("id");
  if (host === "apps.apple.com" || host === "itunes.apple.com") {
    host = "apps.apple.com";
    const app = path.match(/\/id=?(\d+)/)?.[1];
    if (app) path = "/id" + app;
  }
  if (host === "marketplace.visualstudio.com" && url.searchParams.get("itemName"))
    path = "/" + url.searchParams.get("itemName")!.toLowerCase();
  const suffix = /\.(co|org|com|net|gov)\.[a-z]{2}$/.test(host) ? 3 : 2;
  return { key: host + path, domain: host.split(".").slice(-suffix).join(".") };
}

export function marketCitation(item: RadarFinding): MarketPainCitation {
  const url = new URL(item.sourceUrl);
  const { key, domain } = originOf(url);
  const canonicalOriginKey = digest(item.sourceKind + ":" + key);
  const excerptRedacted = Array.from(item.text.trim().replace(/\s+/g, " ")).slice(0, 400).join("");
  const contentSha256 = digest(excerptRedacted);
  return {
    citationId: "ev_mkt_" + digest(canonicalOriginKey + ":" + contentSha256).slice(0, 16),
    sourceKind: item.sourceKind,
    sourceUrl: url.href,
    sourceDomain: domain,
    canonicalOriginKey,
    contentSha256,
    excerptRedacted,
    observedAt: item.observedAt,
    engagementCount: item.engagementCount ?? 0,
    trustZone: "untrusted_external_data",
    manual: !!item.manual,
  };
}

export function uniquePain(citations: readonly MarketPainCitation[]) {
  const seen = new Map<string, MarketPainCitation>(),
    origins = new Map<string, string>();
  const ids = new Set<string>(),
    quotes = new Set<string>();
  for (const c of citations) {
    if (
      !/^ev_mkt_[a-z0-9]{8,24}$/.test(c.citationId) ||
      !c.canonicalOriginKey ||
      !c.sourceDomain ||
      c.trustZone !== "untrusted_external_data" ||
      !c.excerptRedacted.trim() ||
      ids.has(c.citationId)
    )
      continue;
    let key;
    try {
      key = originOf(new URL(c.sourceUrl)).key;
    } catch {
      continue;
    }
    const quote = c.excerptRedacted.toLowerCase().replace(/\s+/g, " ").trim();
    if (quotes.has(quote)) continue;
    quotes.add(quote);
    ids.add(c.citationId);
    const canonical = origins.get(key) ?? c.canonicalOriginKey;
    origins.set(key, canonical);
    const prior = seen.get(canonical);
    if (prior) {
      seen.set(canonical, {
        ...prior,
        engagementCount: Math.max(prior.engagementCount, c.engagementCount),
        additionalExcerpts: [...(prior.additionalExcerpts ?? []), c.excerptRedacted].slice(0, 2),
      });
    } else seen.set(canonical, c);
  }
  return Array.from(seen.values());
}

const patterns: [string, RegExp, number, string][] = [
  [
    "SLOP_AI_WRAPPER",
    /\bai[- ]?(powered\s+)?(?:(?:pdfs?|documents?|emails?|meetings?|notes?|resumes?)\s+(?:summariz\w+|assistant|chat\w*)|(?:wrapper|assistant|chatbot|copilot)\s+for\s+(pdfs?|documents?|emails?|meetings?|notes?|resumes?|social media|students?))\b/i,
    45,
    "A standard assistant already handles this task. Identify a workflow it cannot complete.",
  ],
  [
    "SLOP_COMMODITY_CRUD",
    /\b(another|next[- ]gen|smart|ai)\s+(todo|to-do|habit tracker|note[- ]?taking|calendar|generic crm|project management|invoice generator|link[- ]in[- ]bio)\b/i,
    45,
    "Existing tools cover this category. Name a specific reason a buyer would switch.",
  ],
  [
    "SLOP_VAGUE_WHY_NOW",
    /\b(ai is growing rapidly|everyone uses ai now|remote work is popular|digital transformation|businesses want efficiency)\b/i,
    25,
    "Describe the specific event that changed the economics or feasibility of this work.",
  ],
  [
    "SLOP_NO_WEDGE_BUZZWORDS",
    /\b(all[- ]in[- ]one platform|seamless ai experience|revolutionize|disrupt the industry|uber for|airbnb for)\b/i,
    20,
    "Name the concrete step that becomes easier and how much time or money it saves.",
  ],
  [
    "SLOP_TWO_SIDED_COLD_START",
    /\b(two[- ]sided marketplace|connect buyers and sellers|freelancer marketplace)\b/i,
    30,
    "The service depends on two audiences arriving together. Show how the first user gets value.",
  ],
];

export interface AntiSlopGateResult {
  passed: boolean;
  status: "shortlisted" | "rejected_generic";
  genericityRejectionScore: number;
  distinctPainCount: number;
  distinctOriginDomains: number;
  rejectionReasons: { code: string; penalty: number; detail: string }[];
  counterPositioningOverrideApplied: boolean;
  unicornCeilingScore: number;
  ceilingDiagnosis: CeilingDiagnosis;
  distributionFeasibilityScore: number;
  productWeightPct: number;
  distributionWeightPct: number;
}

const bounded = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function runAntiGenericUnicornGate(
  input: UnicornCandidateInput,
  now = Date.now(),
): AntiSlopGateResult {
  const citations = uniquePain(input.painCitations);
  const distinctPainCount = citations.length;
  const distinctOriginDomains = new Set(citations.map((c) => c.sourceDomain.trim().toLowerCase())).size;
  const reasons: AntiSlopGateResult["rejectionReasons"] = [];
  function issue(code: string, penalty: number, detail: string) {
    reasons.push({ code, penalty, detail });
  }
  const corpus = [
    input.title,
    input.category,
    input.problemStatement,
    input.proposedSolution,
    input.whyNowCatalyst,
  ].join(" ");
  for (const [code, regex, penalty, message] of patterns)
    if (regex.test(corpus)) issue(code, penalty, message);

  const counter =
    input.helmerPowerType === "counter_positioning" &&
    input.incumbentCannibalizationProof.trim().length >= 40;
  const saturated = input.categorySaturationLevel === "hyper_commoditized";
  if (saturated && !counter)
    issue(
      "SATURATED_WITHOUT_COUNTER_POSITIONING",
      45,
      "Show what revenue an incumbent would sacrifice to copy this offer.",
    );
  if (!counter && input.categorySaturationLevel === "crowded_vc")
    issue(
      "CROWDED_VC_WEAK_WEDGE",
      20,
      "A crowded market needs evidence that current vendors cannot match this approach.",
    );
  const earliest = new Date(now);
  earliest.setUTCFullYear(earliest.getUTCFullYear() - 2);
  earliest.setUTCHours(0, 0, 0, 0);
  const observed = input.catalystDate ? Date.parse(input.catalystDate) : null;
  const dated =
    input.whyNowHasDatedStructuralEvent &&
    input.whyNowCatalyst.trim().length >= 25 &&
    (observed === null || (observed >= earliest.getTime() && observed <= now));
  const defensible = !!input.helmerPowerType && input.greenwaldBarrier !== "none";
  const budget = input.asymmetricWedge.trim().length >= 30 && input.buyerBudgetLine.trim().length >= 15;
  if (!dated)
    issue(
      "MISSING_WHY_NOW_INFLECTION",
      25,
      "Describe a dated technical, pricing or regulatory change in the last 24 months.",
    );
  if (!defensible)
    issue("ZERO_STRUCTURAL_MOAT", 25, "Identify both a durable advantage and the barrier that protects it.");
  if (!budget)
    issue(
      "MISSING_WEDGE_OR_BUDGET_LINE",
      25,
      "Explain which step improves and which existing budget the buyer can use.",
    );
  if (distinctPainCount < 5)
    issue(
      "INSUFFICIENT_PAIN_EVIDENCE_DOM_INV_16",
      40,
      "Found " + distinctPainCount + " independent sources. At least five are required.",
    );
  else if (distinctOriginDomains < 2)
    issue(
      "SINGLE_DOMAIN_ECHO_CHAMBER",
      20,
      "All reports come from one domain. Add independent evidence from another domain.",
    );
  const ages = citations.map((c) => (now - Date.parse(c.observedAt)) / 86400000).sort((a, b) => a - b);
  const mid = Math.floor(ages.length / 2);
  const fresh =
    !ages.length ||
    (ages.every((age) => Number.isFinite(age) && age >= 0) &&
      (ages[mid]! + ages[Math.ceil(ages.length / 2) - 1]!) / 2 <= 180);
  if (!fresh) issue("STALE_MARKET_EVIDENCE", 40, "Use dated reports with a median age of 180 days or less.");
  const genericityRejectionScore = bounded(
    reasons.reduce((total, r) => total + r.penalty, saturated && counter ? 15 : 0),
  );
  const sam = input.estimatedAcvUsd * input.addressableAccountsCount;
  const size = sam >= 500e6 ? 35 : sam >= 100e6 ? 25 : sam >= 20e6 ? 14 : 4;
  const expansion = input.expansionMultiplierNrr >= 1.25 ? 25 : input.expansionMultiplierNrr >= 1.05 ? 15 : 5;
  const moat = defensible
    ? ["network_economies", "switching_costs", "counter_positioning"].includes(input.helmerPowerType!)
      ? 25
      : 18
    : 0;
  const margin = input.grossMarginEstimatePct >= 70 ? 15 : input.grossMarginEstimatePct >= 55 ? 9 : 2;
  const unicornCeilingScore = bounded(
    size + expansion + moat + margin - (input.singlePlatformDependencyRisk ? 25 : 0),
  );
  const ceilingDiagnosis =
    unicornCeilingScore >= 70 && sam >= 100e6 && !input.singlePlatformDependencyRisk
      ? "venture_scale_unicorn"
      : unicornCeilingScore >= 42 && sam >= 10e6
        ? "profitable_cash_cow"
        : "indie_trap_capped";
  const distributionFeasibilityScore = bounded(
    50 +
      (input.requiresEnterpriseFieldSalesForFirst100 ? -30 : 20) +
      (input.hasOrganicVisualOrShareableOutput ? 15 : 0) +
      (input.hasReachableNicheCommunities ? 15 : 0) +
      (input.estimatedCacPaybackMonths <= 3 ? 12 : input.estimatedCacPaybackMonths <= 9 ? 4 : -18) -
      (saturated ? 15 : 0),
  );
  const passed =
    genericityRejectionScore < 40 &&
    distinctPainCount >= 5 &&
    distinctOriginDomains >= 2 &&
    dated &&
    defensible &&
    budget &&
    fresh;
  return {
    passed,
    status: passed ? "shortlisted" : "rejected_generic",
    genericityRejectionScore,
    distinctPainCount,
    distinctOriginDomains,
    rejectionReasons: reasons,
    counterPositioningOverrideApplied: saturated && counter,
    unicornCeilingScore,
    ceilingDiagnosis,
    distributionFeasibilityScore,
    ...computeBuildVsDistributionSplit(input),
  };
}
