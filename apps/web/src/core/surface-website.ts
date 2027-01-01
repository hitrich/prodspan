import type { Connector } from "./connector-model";
import type { ProductWebsiteSnapshot, Surface } from "./models";

const MAX_WEBSITE_URL_LENGTH = 2048;

function isPrivateOrLocalHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("::ffff:")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  // Reject bare single-label hostnames (e.g. "intranet") and raw IPv6 literals.
  if (host.includes(":")) return true;
  if (!host.includes(".")) return true;
  return false;
}

/**
 * Validates and normalizes a public HTTPS product website URL.
 * Mirrors backend `normalizePublicHttpsUrl`: strips query & fragment, rejects
 * credentials, non-HTTPS protocols, and localhost/private destinations.
 */
export function normalizeWebsiteUrlInput(raw: string): { url: string | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: null };
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { url: null, error: "Enter a valid https:// website URL." };
  }
  if (trimmed.length > MAX_WEBSITE_URL_LENGTH) {
    return { url: null, error: "Website URL must be 2,048 characters or fewer." };
  }
  if (/^http:\/\//i.test(trimmed)) {
    return { url: null, error: "Use an https:// URL for your product website." };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    return { url: null, error: "Use a public https:// website address." };
  }
  if (!/^https:\/\//i.test(trimmed)) {
    return {
      url: null,
      error: "Enter a full https:// URL (for example, https://yourproduct.com).",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { url: null, error: "Enter a valid https:// website URL." };
  }
  if (parsed.protocol !== "https:") {
    return { url: null, error: "Use a public https:// website address." };
  }
  if (parsed.username || parsed.password) {
    return { url: null, error: "Remove credentials from the website URL." };
  }
  if (parsed.port && parsed.port !== "443") {
    return {
      url: null,
      error: "Use standard HTTPS (port 443) for your product website URL.",
    };
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    return {
      url: null,
      error: "Use a public https:// website address. Local or private network addresses can’t be scanned.",
    };
  }
  const pathname = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  const normalized = parsed.origin + pathname;
  if (normalized.length > MAX_WEBSITE_URL_LENGTH) {
    return { url: null, error: "Website URL must be 2,048 characters or fewer." };
  }
  return { url: normalized };
}

/** Strict public HTTPS URL check for safe external `<a href>` rendering. */
export function safeExternalHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const result = normalizeWebsiteUrlInput(raw);
  return result.error ? null : result.url;
}

/** Compact display host (+ non-root path) for badges, tables, and links. */
export function formatWebsiteHost(url: string | null | undefined): string {
  const safe = safeExternalHttpsUrl(url);
  if (!safe) return "";
  try {
    const parsed = new URL(safe);
    const path = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/, "") : "";
    return parsed.hostname + path;
  } catch {
    return "";
  }
}

const crawlErrorMap: Record<string, string> = {
  UNSAFE_DESTINATION:
    "Use a public https:// website address. Local or private network addresses can’t be scanned.",
  MISSING_WEBSITE_URL: "Add a website URL before scanning.",
  ROBOTS_BLOCKED: "This site’s robots.txt disallows automated scanning.",
  MANUAL_ONLY: "This site requires manual review and can’t be scanned automatically.",
  RESPONSE_TOO_LARGE: "The page exceeded the 256 KB scan limit.",
  INVALID_CONTENT_TYPE: "That address didn’t return an HTML web page.",
  CRAWL_TIMEOUT: "Scanning timed out before the site responded. Try again in a moment.",
  CRAWL_FAILED: "Couldn’t reach that website right now. Check the URL and try again.",
  CRAWLER_UNAVAILABLE: "Website scanning isn’t available right now. Check your network and try again.",
  RATE_LIMIT_EXCEEDED: "Too many scan requests. Wait a minute before scanning again.",
  DEMO_MODE: "Website scanning is turned off in demo workspaces.",
  FORBIDDEN_ROLE: "Only product leads or workspace owners can change a surface’s website URL.",
  READ_ONLY: "This workspace is read only.",
  SESSION_REQUIRED: "Sign in with a workspace session to scan websites.",
};

export function crawlErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const body = (err as { body?: unknown }).body;
    const code =
      body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string"
        ? (body as { code: string }).code
        : body &&
            typeof body === "object" &&
            typeof (body as { error?: { code?: unknown } }).error?.code === "string"
          ? (body as { error: { code: string } }).error.code
          : undefined;
    if (code && crawlErrorMap[code]) return crawlErrorMap[code]!;
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) {
      const upper = msg.trim().toUpperCase().replace(/\s+/g, "_");
      if (crawlErrorMap[upper]) return crawlErrorMap[upper]!;
      return msg;
    }
  }
  return "Couldn’t scan that website right now. Check the URL and try again.";
}

/**
 * Finds the best PostHog-detected public HTTPS origin for a given surface.
 * Prefers a PostHog connector linked directly to `surfaceSlug`; falls back to
 * an unlinked PostHog connector when the workspace has a single surface.
 */
export function detectedOriginForSurface(
  connectors: Connector[] | undefined,
  surfaceSlug: string | undefined,
  totalSurfaces = 1,
): string | null {
  if (!connectors?.length) return null;
  const posthog = connectors.filter(
    (c) => c.provider === "posthog" && !!safeExternalHttpsUrl(c.config?.detected_origin),
  );
  if (!posthog.length) return null;
  if (surfaceSlug) {
    const direct = posthog.find((c) => c.config?.surface_slug === surfaceSlug);
    if (direct) return safeExternalHttpsUrl(direct.config.detected_origin);
  }
  if (totalSurfaces <= 1) {
    const unlinked = posthog.find((c) => !c.config?.surface_slug) ?? posthog[0];
    return unlinked ? safeExternalHttpsUrl(unlinked.config.detected_origin) : null;
  }
  return null;
}

export function anyDetectedPosthogOrigin(connectors: Connector[] | undefined): string | null {
  if (!connectors?.length) return null;
  for (const c of connectors) {
    if (c.provider !== "posthog") continue;
    const safe = safeExternalHttpsUrl(c.config?.detected_origin);
    if (safe) return safe;
  }
  return null;
}

export function websiteSnapshotPreview(snapshot: ProductWebsiteSnapshot | null | undefined) {
  if (!snapshot) return null;
  const pagesCrawled = Number.isFinite(snapshot.pages_crawled)
    ? snapshot.pages_crawled
    : (snapshot.pages?.length ?? 0);
  const title = snapshot.site_title?.trim() || formatWebsiteHost(snapshot.origin || snapshot.entry_url);
  const summary =
    snapshot.value_proposition?.trim() ||
    snapshot.meta_description?.trim() ||
    snapshot.summary_excerpt?.trim() ||
    "";
  return {
    pagesCrawled,
    pagesSkipped: snapshot.pages_skipped ?? 0,
    title,
    summary,
    keyRoutes: snapshot.key_routes ?? [],
    ctas: snapshot.ctas ?? [],
    pricingCues: snapshot.pricing_cues ?? [],
    pages: snapshot.pages ?? [],
    crawledAt: snapshot.crawled_at,
  };
}

export function surfaceWebsiteBadge(surface: Pick<Surface, "website_url" | "website_snapshot">) {
  const host = formatWebsiteHost(surface.website_url);
  if (!host) return null;
  const pages = surface.website_snapshot?.pages_crawled ?? surface.website_snapshot?.pages?.length ?? 0;
  return {
    host,
    pages,
    scanned: !!surface.website_snapshot,
  };
}
