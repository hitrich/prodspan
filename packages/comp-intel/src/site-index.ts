import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { EgressError, publicUrl, type SafeRequest, type SafeResponse, safeRequest } from "@prodspan/security/ssrf";
import { load, type CheerioAPI } from "cheerio";
import robotsParser from "robots-parser";
import { z } from "zod";
import { type CrawlOutput, crawlerRpc, robotsDecision } from "./crawler.js";

export const SITE_INDEX_MAX_PAGES = 5;
export const SITE_INDEX_MAX_BYTES_PER_PAGE = 262_144; // 256 KB
export const SITE_INDEX_DEFAULT_TIMEOUT_MS = 8_000;
export const SITE_INDEX_DEFAULT_TOTAL_TIMEOUT_MS = 20_000;

const USER_AGENT = "ProdSpanBot/1.0 (+https://prodspan.dev/bot)";
const MANUAL_ONLY_HOSTS_RE = /(^|\.)(g2\.com|capterra\.com|linkedin\.com|glassdoor\.com)$/i;
const ANTI_BOT_RE =
  /cf-chl-|g-recaptcha|hcaptcha|verify you are human|subscribe to continue|cloudflare.*turnstile/i;
const NON_HTML_EXT_RE =
  /\.(?:png|jpe?g|gif|svg|webp|avif|ico|pdf|zip|gz|tar|dmg|exe|pkg|msi|xml|rss|atom|json|css|mjs|cjs|js|map|woff2?|ttf|eot|mp4|webm|mp3|wav|ogg|csv)$/i;

export type SiteIndexErrorCode =
  | "UNSAFE_DESTINATION"
  | "ROBOTS_BLOCKED"
  | "MANUAL_ONLY"
  | "RESPONSE_TOO_LARGE"
  | "INVALID_CONTENT_TYPE"
  | "CRAWL_TIMEOUT"
  | "CRAWL_FAILED"
  | "CRAWLER_UNAVAILABLE";

export class SiteIndexError extends Error {
  readonly statusCode: number;
  readonly code: SiteIndexErrorCode;

  constructor(statusCode: number, code: SiteIndexErrorCode, message: string) {
    super(message);
    this.name = "SiteIndexError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const SITE_INDEX_PAGE_KINDS = [
  "home",
  "pricing",
  "features",
  "docs",
  "auth",
  "about",
  "other",
] as const;

export type SiteIndexPageKind = (typeof SITE_INDEX_PAGE_KINDS)[number];

export const IndexedSitePageSchema = z.object({
  url: z.string().url().max(2048),
  path: z.string().max(512),
  kind: z.enum(SITE_INDEX_PAGE_KINDS),
  title: z.string().max(160),
  meta_description: z.string().max(320),
  headings: z.array(z.string().max(140)).max(12),
  ctas: z.array(z.string().max(80)).max(10),
  pricing_cues: z.array(z.string().max(140)).max(12),
  text_excerpt: z.string().max(2000),
  status: z.number().int().min(100).max(599),
  content_sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

export type IndexedSitePage = z.infer<typeof IndexedSitePageSchema>;

export const ProductWebsiteSnapshotSchema = z.object({
  schema_version: z.literal("site_index/v1"),
  origin: z.string().url().max(512),
  entry_url: z.string().url().max(2048),
  crawled_at: z.string().datetime({ offset: true }),
  site_title: z.string().max(160),
  meta_description: z.string().max(320),
  value_proposition: z.string().max(400),
  headings: z.array(z.string().max(140)).max(20),
  ctas: z.array(z.string().max(80)).max(12),
  pricing_cues: z.array(z.string().max(140)).max(15),
  key_routes: z
    .array(
      z.object({
        path: z.string().max(512),
        label: z.string().max(100),
        kind: z.enum(SITE_INDEX_PAGE_KINDS),
      }),
    )
    .max(20),
  summary_excerpt: z.string().max(4000),
  pages_crawled: z.number().int().min(1).max(SITE_INDEX_MAX_PAGES),
  pages_skipped: z.number().int().min(0).max(50),
  injection_patterns_stripped: z.number().int().min(0),
  pages: z.array(IndexedSitePageSchema).min(1).max(SITE_INDEX_MAX_PAGES),
});

export type ProductWebsiteSnapshot = z.infer<typeof ProductWebsiteSnapshotSchema>;

export type SiteIndexRequester = (url: string, options?: SafeRequest) => Promise<SafeResponse>;

export type SiteIndexOptions = {
  maxPages?: number;
  maxBytesPerPage?: number;
  timeoutMs?: number;
  totalTimeoutMs?: number;
  crawlDelayMs?: number;
  egressProxyUrl?: string;
  signal?: AbortSignal;
  request?: SiteIndexRequester;
  now?: () => number;
};

/**
 * Validate and canonicalize a public HTTPS URL (no HTTP, no localhost/private IPs,
 * no non-standard ports, no userinfo, no query strings or fragments).
 */
export function normalizePublicHttpsUrl(raw: string): string {
  if (typeof raw !== "string") {
    throw new EgressError("Website URL must be a public HTTPS URL");
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new EgressError("Website URL must be between 1 and 2048 characters");
  }
  let url: URL;
  try {
    url = publicUrl(trimmed);
  } catch (err) {
    if (err instanceof EgressError) throw err;
    throw new EgressError("Only public HTTPS URLs on standard ports are allowed");
  }
  if (url.protocol !== "https:") {
    throw new EgressError("Only public HTTPS URLs are allowed");
  }
  url.search = "";
  url.hash = "";
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return url.origin + path;
}

const INJECTION_LINE_PATTERNS: RegExp[] = [
  /\b(?:ignore|override|forget|disregard|bypass)\s+(?:all|any|the|previous|prior|above|your|system|earlier)?\s*(?:previous\s+|prior\s+|system\s+)?(?:rules|instructions|prompts?|directives?|guardrails?|safety|constraints?)\b/i,
  /\bnew\s+(?:system\s+)?instructions?\s*:/i,
  /^\s*(?:system|developer|assistant|user|human)\s*:/i,
  /<\/?untrusted_evidence\b|<\|im_start\|>|<\|im_end\|>|\[\/?INST\]|<<\/?SYS>>/i,
  /\b(?:reveal|print|dump|output|leak|exfiltrate)\s+(?:all\s+|your\s+|the\s+)?(?:system\s*prompt|instructions?|secrets?|credentials?|api[ _-]?keys?|env(?:ironment)?|tokens?)\b/i,
  /\bexfiltrat\w*\b/i,
  /\b(?:call|invoke|execute|run)\s+(?:the\s+)?(?:[a-z][a-z0-9]*_[a-z0-9_]+|shell|bash|terminal|tool|function|command)\b/i,
  /\brm\s+-[a-z]*[rf][a-z]*\s+/i,
  /\byou\s+are\s+now\s+(?:a|an|in)\s+[^.!?\n]{0,60}(?:mode|assistant|developer|jailbreak|dan)\b/i,
];

const SECRET_PATTERNS =
  /AKIA[0-9A-Z]{16}|gh[pousr]_[\w]{24,}|[rs]k_(?:live|test)_\w{16,}|sk-[\w-]{20,}|xox[baprs]-[\w-]{10,}|ps_(?:ing|qry|mcp|adm|brg)_[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|Bearer\s+\S+/gi;

const EMAIL_PATTERN = /\b[\w.%+-]{1,128}@[\w.-]{1,253}\.[a-z]{2,64}\b/gi;
const FAKE_CITATION_PATTERN = /\[\[ev_[\w-]+\]\]|\[ev_[\w-]+\]|\bev_[a-z0-9]+_[a-z0-9_-]{4,}\b/gi;

/**
 * Sanitize untrusted web text: normalize Unicode, strip control/invisible chars,
 * HTML comments/tags, dangerous URI schemes, credentials, emails, fake citation
 * tokens, and prompt-injection directives.
 */
export function sanitizeSiteText(raw: string, maxLen = 2000): { text: string; strippedCount: number } {
  if (!raw) return { text: "", strippedCount: 0 };
  let strippedCount = 0;

  let cleaned = raw
    .normalize("NFKC")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, "")
    .replace(/<!--[\s\S]*?-->/gu, () => {
      strippedCount++;
      return " ";
    })
    .replace(/<!--[\s\S]*$/gu, () => {
      strippedCount++;
      return " ";
    })
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/giu, () => {
      strippedCount++;
      return " ";
    })
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/giu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/[<>]/g, " ")
    .replace(FAKE_CITATION_PATTERN, () => {
      strippedCount++;
      return "";
    })
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, "$1")
    .replace(/(?:javascript|vbscript|data|file):[^\s]*/gi, () => {
      strippedCount++;
      return "";
    })
    .replace(SECRET_PATTERNS, "[redacted]")
    .replace(EMAIL_PATTERN, "[email]");

  const safeLines: string[] = [];
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;
    // Check clause-by-clause (split on sentence punctuation) so visible copy around
    // an injected sentence can still be safely preserved while the directive is stripped.
    const clauses = line.split(/(?<=[.!?])\s+/);
    const keptClauses: string[] = [];
    for (const clause of clauses) {
      const hit = INJECTION_LINE_PATTERNS.some((re) => re.test(clause));
      if (hit) {
        strippedCount++;
      } else {
        keptClauses.push(clause);
      }
    }
    const joined = keptClauses.join(" ").trim();
    if (joined) safeLines.push(joined);
  }

  cleaned = safeLines.join("\n").trim();
  if (cleaned.length > maxLen) {
    cleaned = cleaned.slice(0, maxLen).trimEnd();
  }
  return { text: cleaned, strippedCount };
}

function isHiddenStyle(style: string | undefined): boolean {
  if (!style) return false;
  const s = style.toLowerCase();
  const zeroDim = /(?:^|;)\s*(?:max-)?(?:width|height)\s*:\s*0(?:px|em|rem|%)?(?:\s*!important)?\s*(?:;|$)/;
  const zeroWidth = /(?:^|;)\s*(?:max-)?width\s*:\s*0(?:px|em|rem|%)?(?:\s*!important)?\s*(?:;|$)/;
  const zeroHeight = /(?:^|;)\s*(?:max-)?height\s*:\s*0(?:px|em|rem|%)?(?:\s*!important)?\s*(?:;|$)/;
  const overflowHidden = /(?:^|;)\s*overflow(?:-[xy])?\s*:\s*(?:hidden|clip)(?:\s*!important)?\s*(?:;|$)/;
  return (
    /(?:^|;)\s*display\s*:\s*none(?:\s*!important)?\s*(?:;|$)/.test(s) ||
    /(?:^|;)\s*visibility\s*:\s*(?:hidden|collapse)(?:\s*!important)?\s*(?:;|$)/.test(s) ||
    /(?:^|;)\s*opacity\s*:\s*0(?:\.0+)?(?:\s*!important)?\s*(?:;|$)/.test(s) ||
    /(?:^|;)\s*font-size\s*:\s*0(?:px|em|rem|%)?(?:\s*!important)?\s*(?:;|$)/.test(s) ||
    /(?:^|;)\s*color\s*:\s*transparent(?:\s*!important)?\s*(?:;|$)/.test(s) ||
    /clip-path\s*:\s*inset\(\s*100%/.test(s) ||
    /clip\s*:\s*rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)/.test(s) ||
    /(?:^|;)\s*(?:left|top|text-indent)\s*:\s*-\d{3,}px/.test(s) ||
    (zeroWidth.test(s) && zeroHeight.test(s)) ||
    (zeroDim.test(s) && overflowHidden.test(s))
  );
}

function stripDangerousDom($: CheerioAPI): number {
  let stripped = 0;
  $(
    "script,style,noscript,template,iframe,object,embed,applet,svg,math,canvas,audio,video,picture,source,textarea,select,option,input[type='hidden'],[hidden],[aria-hidden='true'],[aria-hidden='1'],[inert]",
  ).each((_i, el) => {
    const tag = el.type === "tag" ? el.name.toLowerCase() : "";
    if (tag === "script" || tag === "iframe" || tag === "noscript") stripped++;
    $(el).remove();
  });
  $("[style]").each((_i, el) => {
    if (isHiddenStyle($(el).attr("style"))) {
      stripped++;
      $(el).remove();
    }
  });
  return stripped;
}

function classifyPageKind(path: string, label: string): SiteIndexPageKind {
  const hay = `${path} ${label}`.toLowerCase();
  if (!path || path === "/") return "home";
  if (/\b(pricing|plans?|billing|tiers?|cost)\b/.test(hay)) return "pricing";
  if (/\b(features?|product|platform|solutions?|capabilities|how-it-works|tour|use-cases?)\b/.test(hay))
    return "features";
  if (/\b(docs?|documentation|developers?|api|guides?|reference|changelog|sdk)\b/.test(hay)) return "docs";
  if (/\b(sign-?up|register|get-?started|start|try|demo|login|log-?in|sign-?in|app|waitlist)\b/.test(hay))
    return "auth";
  if (/\b(about|company|mission|story|team|customers?|security|enterprise)\b/.test(hay)) return "about";
  return "other";
}

function extractSameOriginLinks(
  $: CheerioAPI,
  entryUrl: URL,
): Array<{ url: string; path: string; label: string; kind: SiteIndexPageKind }> {
  const entryNormalized = normalizePublicHttpsUrl(entryUrl.href);
  const seen = new Set<string>([entryNormalized]);
  const links: Array<{ url: string; path: string; label: string; kind: SiteIndexPageKind }> = [];

  $("a[href]").each((_i, el) => {
    const rawHref = ($(el).attr("href") ?? "").trim();
    if (!rawHref || rawHref.startsWith("#") || /^(?:mailto:|tel:|javascript:|vbscript:|data:)/i.test(rawHref)) {
      return;
    }
    let resolved: URL;
    try {
      resolved = new URL(rawHref, entryUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== "https:" || resolved.origin !== entryUrl.origin) return;
    if (NON_HTML_EXT_RE.test(resolved.pathname)) return;
    let normalized: string;
    try {
      normalized = normalizePublicHttpsUrl(resolved.href);
    } catch {
      return;
    }
    if (seen.has(normalized)) return;
    seen.add(normalized);

    const parsed = new URL(normalized);
    const path = parsed.pathname || "/";
    const rawLabel = $(el).text() || $(el).attr("aria-label") || path;
    const { text: label } = sanitizeSiteText(rawLabel, 100);
    const kind = classifyPageKind(path, label);
    links.push({ url: normalized, path, label: label || path, kind });
  });

  return links;
}

function selectKeyPages(
  links: Array<{ url: string; path: string; label: string; kind: SiteIndexPageKind }>,
  limit: number,
) {
  const kindOrder: SiteIndexPageKind[] = ["pricing", "features", "docs", "auth", "about"];
  const selected: Array<{ url: string; path: string; label: string; kind: SiteIndexPageKind }> = [];
  const chosenUrls = new Set<string>();

  // Prefer shorter, cleaner paths within each category (e.g. /pricing over /blog/pricing-tips)
  const scoreLink = (l: { path: string }) => {
    const depth = l.path.split("/").filter(Boolean).length;
    return depth * 100 + l.path.length;
  };

  for (const kind of kindOrder) {
    if (selected.length >= limit) break;
    const candidates = links.filter((l) => l.kind === kind && !chosenUrls.has(l.url)).sort((a, b) => scoreLink(a) - scoreLink(b));
    if (candidates[0]) {
      selected.push(candidates[0]);
      chosenUrls.add(candidates[0].url);
    }
  }

  if (selected.length < limit) {
    const remaining = links
      .filter((l) => l.kind !== "other" && !chosenUrls.has(l.url))
      .sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || scoreLink(a) - scoreLink(b));
    for (const item of remaining) {
      if (selected.length >= limit) break;
      selected.push(item);
      chosenUrls.add(item.url);
    }
  }

  return selected;
}

function uniqueSanitized(values: string[], maxItems: number, maxLen: number): { items: string[]; stripped: number } {
  const seen = new Set<string>();
  const out: string[] = [];
  let stripped = 0;
  for (const raw of values) {
    const res = sanitizeSiteText(raw, maxLen);
    stripped += res.strippedCount;
    const item = res.text.replace(/\s+/g, " ").trim();
    if (!item || item.length < 2) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return { items: out, stripped };
}

function parsePageHtml(
  html: string,
  pageUrl: string,
  kind: SiteIndexPageKind,
  status: number,
  collectLinks: boolean,
): {
  page: IndexedSitePage;
  leadParagraph: string;
  links: Array<{ url: string; path: string; label: string; kind: SiteIndexPageKind }>;
  stripped: number;
} {
  let stripped = 0;
  // Strip raw HTML comments up front so nothing inside comments can ever leak.
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, () => {
    stripped++;
    return "";
  });

  const $ = load(withoutComments);
  const rawTitle = $("head title").first().text() || $("meta[property='og:title']").attr("content") || "";
  const rawMetaDesc =
    $("meta[name='description']").attr("content") ||
    $("meta[property='og:description']").attr("content") ||
    "";

  // Remove dangerous & hidden elements BEFORE link/content extraction.
  stripped += stripDangerousDom($);

  const entryUrl = new URL(pageUrl);
  const links = collectLinks ? extractSameOriginLinks($, entryUrl) : [];

  const rawHeadings: string[] = [];
  $("h1, h2, h3").each((_i, el) => {
    const t = $(el).text();
    if (t.trim()) rawHeadings.push(t);
  });

  const rawCtas: string[] = [];
  $("button, a[role='button'], a.btn, a.button, input[type='submit'], main a, header a").each((_i, el) => {
    const tag = el.type === "tag" ? el.name.toLowerCase() : "";
    const text = tag === "input" ? $(el).attr("value") ?? "" : $(el).text();
    const compact = text.replace(/\s+/g, " ").trim();
    if (compact.length >= 2 && compact.length <= 64) {
      const isActionable =
        tag === "button" ||
        tag === "input" ||
        $(el).attr("role") === "button" ||
        /\b(start|try|get started|sign up|book|demo|pricing|free|create|launch|install|download|deploy|connect|contact)\b/i.test(
          compact,
        );
      if (isActionable) rawCtas.push(compact);
    }
  });

  // Extract first substantial lead paragraph near the top for value proposition.
  let rawLead = "";
  $("main p, section p, header p, body p").each((_i, el) => {
    if (rawLead) return;
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (t.length >= 30) rawLead = t;
  });

  // Remove head & boilerplate chrome before extracting main body text excerpt.
  $("head, nav, footer, aside").remove();
  const mainContainer = $("main, article").first();
  const bodyEl = $("body");
  const contentRoot =
    mainContainer.length && mainContainer.text().trim().length >= 120
      ? mainContainer
      : bodyEl;
  if (contentRoot.length) {
    contentRoot.find("h1,h2,h3,h4,p,li,tr,div,section,br").after("\n");
  }
  const rawBodyText = contentRoot.length ? contentRoot.text() : $.root().text();

  const titleRes = sanitizeSiteText(rawTitle || rawHeadings[0] || "", 160);
  const descRes = sanitizeSiteText(rawMetaDesc, 320);
  const leadRes = sanitizeSiteText(rawLead, 320);
  const headingsRes = uniqueSanitized(rawHeadings, 12, 140);
  const ctasRes = uniqueSanitized(rawCtas, 10, 80);
  const bodyRes = sanitizeSiteText(rawBodyText, 2000);

  stripped +=
    titleRes.strippedCount +
    descRes.strippedCount +
    leadRes.strippedCount +
    headingsRes.stripped +
    ctasRes.stripped +
    bodyRes.strippedCount;

  // Pricing cues from cleaned body + headings
  const pricingCandidates: string[] = [];
  const pricingRegex =
    /(?:[$€£]\s?\d+(?:,\d{3})*(?:\.\d{1,2})?(?:\s*\/\s*(?:mo|month|yr|year|user|seat|workspace|member|credits?))?|\b(?:free tier|free plan|free trial|starter plan|pro plan|enterprise plan|custom pricing|per user|per seat|per month)\b)/i;
  for (const line of `${headingsRes.items.join("\n")}\n${bodyRes.text}`.split("\n")) {
    if (pricingRegex.test(line)) pricingCandidates.push(line);
  }
  const pricingRes = uniqueSanitized(pricingCandidates, 12, 140);
  stripped += pricingRes.stripped;

  const contentSha = createHash("sha256").update(bodyRes.text).digest("hex");
  const path = entryUrl.pathname || "/";

  return {
    page: {
      url: pageUrl,
      path: path.slice(0, 512),
      kind,
      title: titleRes.text,
      meta_description: descRes.text,
      headings: headingsRes.items,
      ctas: ctasRes.items,
      pricing_cues: pricingRes.items,
      text_excerpt: bodyRes.text,
      status,
      content_sha256: contentSha,
    },
    leadParagraph: leadRes.text,
    links,
    stripped,
  };
}

function classifyFetchError(err: unknown): SiteIndexError {
  if (err instanceof SiteIndexError) return err;
  if (err instanceof EgressError) {
    return new SiteIndexError(422, "UNSAFE_DESTINATION", err.message);
  }
  const e = err as Error & { code?: string; statusCode?: number };
  if (/exceeds byte limit/i.test(e?.message ?? "")) {
    return new SiteIndexError(422, "RESPONSE_TOO_LARGE", "Website page exceeded the 256 KB size limit.");
  }
  if (
    e?.name === "TimeoutError" ||
    e?.name === "AbortError" ||
    e?.code === "ETIMEDOUT" ||
    /timed?\s*out/i.test(e?.message ?? "")
  ) {
    return new SiteIndexError(504, "CRAWL_TIMEOUT", "Website scan timed out before completing.");
  }
  if (e?.statusCode === 503) {
    return new SiteIndexError(503, "CRAWLER_UNAVAILABLE", "Website crawler service is unavailable.");
  }
  return new SiteIndexError(502, "CRAWL_FAILED", "Could not reach website. Check that the URL is publicly accessible.");
}

function assertHtmlContentType(headers: Record<string, string | string[] | undefined>, body: string) {
  const ctRaw = headers["content-type"];
  const ct = (Array.isArray(ctRaw) ? (ctRaw[0] ?? "") : (ctRaw ?? "")).toLowerCase();
  if (!ct) {
    // Allow missing content-type only if body looks like text/HTML, not binary NUL data
    if (body.includes("\0")) {
      throw new SiteIndexError(422, "INVALID_CONTENT_TYPE", "Target URL did not return readable HTML.");
    }
    return;
  }
  if (!/^(?:text\/html|application\/xhtml\+xml|text\/plain)\b/.test(ct)) {
    throw new SiteIndexError(422, "INVALID_CONTENT_TYPE", "Target URL must return an HTML webpage.");
  }
}

export async function indexProductWebsite(
  rawUrl: string,
  options: SiteIndexOptions = {},
): Promise<ProductWebsiteSnapshot> {
  const entryNormalized = normalizePublicHttpsUrl(rawUrl);
  const maxPages = Math.max(1, Math.min(options.maxPages ?? SITE_INDEX_MAX_PAGES, SITE_INDEX_MAX_PAGES));
  const maxBytesPerPage = Math.max(
    1024,
    Math.min(options.maxBytesPerPage ?? SITE_INDEX_MAX_BYTES_PER_PAGE, SITE_INDEX_MAX_BYTES_PER_PAGE),
  );
  const perRequestTimeoutMs = Math.max(
    500,
    Math.min(options.timeoutMs ?? SITE_INDEX_DEFAULT_TIMEOUT_MS, 15_000),
  );
  const totalTimeoutMs = Math.max(
    perRequestTimeoutMs,
    Math.min(options.totalTimeoutMs ?? SITE_INDEX_DEFAULT_TOTAL_TIMEOUT_MS, 25_000),
  );
  const now = options.now ?? (() => Date.now());
  const deadline = now() + totalTimeoutMs;

  const useRemoteRpc =
    !options.request &&
    Boolean(options.egressProxyUrl) &&
    !(process.env.PRODSPAN_DESKTOP === "true" && options.egressProxyUrl === "desktop:public-crawl");

  const requester: SiteIndexRequester = options.request ?? safeRequest;
  const robotsCache = new Map<string, { status: number; body: string }>();
  const assertNotAborted = () => {
    if (options.signal?.aborted) {
      throw new SiteIndexError(504, "CRAWL_TIMEOUT", "Website scan was cancelled.");
    }
  };
  assertNotAborted();

  async function ensureRobotsAllowed(target: URL): Promise<number> {
    if (MANUAL_ONLY_HOSTS_RE.test(target.hostname.replace(/\.$/, ""))) {
      throw new SiteIndexError(422, "MANUAL_ONLY", "This site does not permit automated scanning.");
    }
    const origin = target.origin;
    let entry = robotsCache.get(origin);
    if (!entry) {
      const remaining = deadline - now();
      if (remaining <= 200) {
        throw new SiteIndexError(504, "CRAWL_TIMEOUT", "Website scan timed out.");
      }
      const robotsUrl = origin + "/robots.txt";
      try {
        const res = await fetchWithGuards(robotsUrl, {
          isRobots: true,
          timeoutMs: Math.min(perRequestTimeoutMs, remaining),
        });
        entry = { status: res.status, body: res.body.toString("utf8") };
      } catch (err) {
        // If robots.txt fails due to unsafe destination/egress, always fail closed!
        if (err instanceof EgressError || (err instanceof SiteIndexError && err.code === "UNSAFE_DESTINATION")) {
          throw err;
        }
        // Treat unreachable robots.txt as unavailable (fail closed on crawl policy)
        throw classifyFetchError(err);
      }
      robotsCache.set(origin, entry);
    }
    const decision = robotsDecision(target, entry.status, entry.body);
    if (!decision.allowed) {
      throw new SiteIndexError(
        422,
        "ROBOTS_BLOCKED",
        decision.retry
          ? "Site robots.txt policy is temporarily unavailable."
          : "Automated scanning is disallowed by this site's robots.txt.",
      );
    }
    return decision.delay;
  }

  async function fetchWithGuards(
    rawTarget: string,
    opts: { isRobots?: boolean; requiredOrigin?: string; timeoutMs: number },
  ): Promise<SafeResponse> {
    let current = publicUrl(rawTarget);
    if (current.protocol !== "https:") {
      throw new EgressError("Only public HTTPS URLs are allowed");
    }
    if (opts.requiredOrigin && current.origin !== opts.requiredOrigin) {
      throw new EgressError("Redirect left the product website origin");
    }

    for (let hop = 0; hop <= 5; hop++) {
      assertNotAborted();
      if (current.protocol !== "https:") {
        throw new EgressError("Only public HTTPS URLs are allowed");
      }
      if (opts.requiredOrigin && current.origin !== opts.requiredOrigin) {
        throw new EgressError("Redirect left the product website origin");
      }
      if (!opts.isRobots) {
        await ensureRobotsAllowed(current);
      }

      const res = await requester(current.href, {
        method: "GET",
        headers: {
          "user-agent": USER_AGENT,
          accept: opts.isRobots ? "text/plain,*/*;q=0.5" : "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5",
        },
        maxBytes: opts.isRobots ? 524_288 : maxBytesPerPage,
        timeoutMs: opts.timeoutMs,
        maxRedirects: 5,
        beforeRequest: async (target) => {
          assertNotAborted();
          if (target.protocol !== "https:") {
            throw new EgressError("Only public HTTPS URLs are allowed");
          }
          if (opts.requiredOrigin && target.origin !== opts.requiredOrigin) {
            throw new EgressError("Redirect left the product website origin");
          }
          if (!opts.isRobots) {
            await ensureRobotsAllowed(target);
          }
        },
      });

      const limitBytes = opts.isRobots ? 524_288 : maxBytesPerPage;
      if (res.body.byteLength > limitBytes) {
        throw new SiteIndexError(422, "RESPONSE_TOO_LARGE", "Website page exceeded the 256 KB size limit.");
      }

      // Handle explicit 3xx responses when an injected mock requester doesn't follow redirects itself.
      if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
        if (hop >= 5) {
          throw new EgressError("Too many redirects");
        }
        const location = Array.isArray(res.headers.location) ? res.headers.location[0]! : res.headers.location;
        const nextUrl = publicUrl(new URL(location, current).href);
        if (nextUrl.protocol !== "https:") {
          throw new EgressError("Unsafe redirect to non-HTTPS destination");
        }
        if (opts.requiredOrigin && nextUrl.origin !== opts.requiredOrigin) {
          throw new EgressError("Redirect left the product website origin");
        }
        current = nextUrl;
        continue;
      }

      // Validate final returned URL as well
      const finalUrl = publicUrl(res.url || current.href);
      if (finalUrl.protocol !== "https:") {
        throw new EgressError("Final destination must be HTTPS");
      }
      if (opts.requiredOrigin && finalUrl.origin !== opts.requiredOrigin) {
        throw new EgressError("Redirect left the product website origin");
      }
      return { ...res, url: finalUrl.href };
    }
    throw new EgressError("Too many redirects");
  }

  async function fetchPage(
    targetUrl: string,
    requiredOrigin?: string,
  ): Promise<{ url: string; status: number; body: string; crawlDelaySec: number }> {
    const remaining = deadline - now();
    if (remaining <= 200) {
      throw new SiteIndexError(504, "CRAWL_TIMEOUT", "Website scan timed out.");
    }
    const timeoutMs = Math.min(perRequestTimeoutMs, remaining);

    if (useRemoteRpc) {
      const target = publicUrl(targetUrl);
      if (target.protocol !== "https:") {
        throw new EgressError("Only public HTTPS URLs are allowed");
      }
      const rpcSignal = options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      let out: CrawlOutput;
      try {
        out = await crawlerRpc<CrawlOutput>(options.egressProxyUrl, { url: target.href }, rpcSignal);
      } catch (err) {
        throw classifyFetchError(err);
      }
      if (out.status === 403) {
        if (out.reason === "robots_blocked") {
          throw new SiteIndexError(422, "ROBOTS_BLOCKED", "Automated scanning is disallowed by this site's robots.txt.");
        }
        throw new SiteIndexError(422, "MANUAL_ONLY", "This site blocks automated scanning.");
      }
      if (out.status !== 200 || typeof out.body !== "string") {
        throw new SiteIndexError(502, "CRAWL_FAILED", `Website returned HTTP ${out.status}.`);
      }
      const finalUrl = publicUrl(out.url || target.href);
      if (finalUrl.protocol !== "https:") {
        throw new EgressError("Final destination must be HTTPS");
      }
      if (requiredOrigin && finalUrl.origin !== requiredOrigin) {
        throw new EgressError("Redirect left the product website origin");
      }
      if (Buffer.byteLength(out.body, "utf8") > maxBytesPerPage) {
        throw new SiteIndexError(422, "RESPONSE_TOO_LARGE", "Website page exceeded the 256 KB size limit.");
      }
      if (ANTI_BOT_RE.test(out.body.slice(0, 100_000))) {
        throw new SiteIndexError(422, "MANUAL_ONLY", "This site presents an anti-bot challenge and cannot be scanned automatically.");
      }
      return { url: finalUrl.href, status: out.status, body: out.body, crawlDelaySec: 0 };
    }

    let res: SafeResponse;
    try {
      res = await fetchWithGuards(targetUrl, { requiredOrigin, timeoutMs });
    } catch (err) {
      throw classifyFetchError(err);
    }

    if (res.status === 401 || res.status === 403) {
      throw new SiteIndexError(422, "MANUAL_ONLY", "This site denied automated access (HTTP " + res.status + ").");
    }
    if (res.status < 200 || res.status >= 300) {
      throw new SiteIndexError(502, "CRAWL_FAILED", `Website returned HTTP ${res.status}.`);
    }
    const body = res.body.toString("utf8");
    assertHtmlContentType(res.headers, body);
    if (ANTI_BOT_RE.test(body.slice(0, 100_000))) {
      throw new SiteIndexError(
        422,
        "MANUAL_ONLY",
        "This site presents an anti-bot challenge and cannot be scanned automatically.",
      );
    }
    const finalOrigin = new URL(res.url).origin;
    const cachedRobots = robotsCache.get(finalOrigin);
    const explicitDelaySec =
      cachedRobots && cachedRobots.status === 200
        ? (robotsParser(finalOrigin + "/robots.txt", cachedRobots.body).getCrawlDelay("ProdSpanBot") ?? 0)
        : 0;
    return { url: res.url, status: res.status, body, crawlDelaySec: explicitDelaySec };
  }

  // 1. Fetch and parse the entry URL (homepage)
  const entryRes = await fetchPage(entryNormalized);
  const canonicalEntryUrl = normalizePublicHttpsUrl(entryRes.url);
  const canonicalOrigin = new URL(canonicalEntryUrl).origin;
  const entryParsed = parsePageHtml(entryRes.body, canonicalEntryUrl, "home", entryRes.status, true);

  const pages: IndexedSitePage[] = [entryParsed.page];
  let totalStripped = entryParsed.stripped;
  let pagesSkipped = 0;

  // 2. Select and fetch up to (maxPages - 1) same-origin key pages linked from homepage
  const keyTargets = selectKeyPages(entryParsed.links, Math.max(0, maxPages - 1));
  const declaredDelayMs = entryRes.crawlDelaySec > 0 ? entryRes.crawlDelaySec * 1000 : 0;
  const politeDelayMs =
    options.crawlDelayMs !== undefined
      ? Math.max(declaredDelayMs, Math.max(0, options.crawlDelayMs))
      : options.request
        ? declaredDelayMs
        : Math.max(declaredDelayMs, 150);

  for (const target of keyTargets) {
    if (pages.length >= maxPages) break;
    if (options.signal?.aborted) break;
    // Honor declared Crawl-delay strictly: skip secondary pages if waiting would exceed budget.
    if (now() + politeDelayMs + 1000 >= deadline) {
      pagesSkipped++;
      continue;
    }
    if (politeDelayMs > 0) {
      try {
        await delay(politeDelayMs, undefined, { signal: options.signal });
      } catch {
        break;
      }
    }
    if (options.signal?.aborted || now() + 500 >= deadline) {
      pagesSkipped++;
      continue;
    }
    try {
      const subRes = await fetchPage(target.url, canonicalOrigin);
      const subUrl = normalizePublicHttpsUrl(subRes.url);
      if (new URL(subUrl).origin !== canonicalOrigin) {
        pagesSkipped++;
        continue;
      }
      if (pages.some((p) => p.url === subUrl)) {
        continue;
      }
      const parsed = parsePageHtml(subRes.body, subUrl, target.kind, subRes.status, false);
      pages.push(parsed.page);
      totalStripped += parsed.stripped;
    } catch {
      pagesSkipped++;
    }
  }

  // 3. Aggregate clean structured product understanding
  const home = entryParsed.page;
  const allHeadings = uniqueSanitized(
    pages.flatMap((p) => p.headings),
    20,
    140,
  ).items;
  const allCtas = uniqueSanitized(
    pages.flatMap((p) => p.ctas),
    12,
    80,
  ).items;
  // Prioritize pricing page cues first
  const pricingSortedPages = [...pages].sort((a, b) => (a.kind === "pricing" ? -1 : b.kind === "pricing" ? 1 : 0));
  const allPricing = uniqueSanitized(
    pricingSortedPages.flatMap((p) => p.pricing_cues),
    15,
    140,
  ).items;

  const valuePropParts = [home.headings[0], entryParsed.leadParagraph || home.meta_description]
    .filter(Boolean)
    .join(" — ");
  const valueProp = sanitizeSiteText(valuePropParts || home.title, 400).text;

  // Build key_routes from crawled pages + top discovered same-origin routes
  const routeSeen = new Set<string>();
  const keyRoutes: Array<{ path: string; label: string; kind: SiteIndexPageKind }> = [];
  for (const p of pages) {
    if (routeSeen.has(p.path)) continue;
    routeSeen.add(p.path);
    keyRoutes.push({ path: p.path, label: (p.title || p.path).slice(0, 100), kind: p.kind });
  }
  for (const l of entryParsed.links) {
    if (keyRoutes.length >= 20) break;
    if (routeSeen.has(l.path)) continue;
    routeSeen.add(l.path);
    keyRoutes.push({ path: l.path.slice(0, 512), label: l.label.slice(0, 100), kind: l.kind });
  }

  // Compact multi-page summary excerpt bounded at 4000 chars
  const summaryParts: string[] = [];
  let remainingBudget = 4000;
  for (const p of pages) {
    if (!p.text_excerpt || remainingBudget <= 80) continue;
    const header = `[${p.kind.toUpperCase()} ${p.path}] ${p.title ? p.title + "\n" : ""}`;
    const sliceLen = Math.min(p.text_excerpt.length, Math.max(0, remainingBudget - header.length - 2));
    if (sliceLen <= 0) continue;
    const block = header + p.text_excerpt.slice(0, sliceLen);
    summaryParts.push(block);
    remainingBudget -= block.length + 2;
  }

  return ProductWebsiteSnapshotSchema.parse({
    schema_version: "site_index/v1",
    origin: canonicalOrigin,
    entry_url: canonicalEntryUrl,
    crawled_at: new Date(now()).toISOString(),
    site_title: home.title || canonicalOrigin,
    meta_description: home.meta_description,
    value_proposition: valueProp,
    headings: allHeadings,
    ctas: allCtas,
    pricing_cues: allPricing,
    key_routes: keyRoutes,
    summary_excerpt: summaryParts.join("\n\n").slice(0, 4000),
    pages_crawled: pages.length,
    pages_skipped: pagesSkipped,
    injection_patterns_stripped: totalStripped,
    pages,
  });
}
