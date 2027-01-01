import { setTimeout as delay } from "node:timers/promises";
import { publicUrl, resolvePublic, type SafeResponse, safeRequest } from "@prodspan/security/ssrf";
import robotsParser from "robots-parser";
import { z } from "zod";

const userAgent = "ProdSpanBot/1.0 (+https://prodspan.dev/bot)";
const headers = { "user-agent": userAgent };
export const crawlSchema = z.object({
  url: z.string().url().max(2048),
  validateOnly: z.boolean().default(false),
  etag: z.string().max(1024).nullish(),
  last_modified: z.string().max(128).nullish(),
});
export type CrawlInput = z.input<typeof crawlSchema>;
export type CrawlOutput = {
  status: number;
  body?: string;
  url: string;
  etag?: string;
  last_modified?: string;
  retry_after?: number;
  reason?: string;
};
export function robotsDecision(url: URL, status: number, body: string) {
  const file = robotsParser(url.origin + "/robots.txt", status === 200 ? body : "");
  if (![200, 404, 410].includes(status))
    return { allowed: false, retry: ![401, 403].includes(status), delay: 5 };
  return {
    allowed: file.isAllowed(url.href, "ProdSpanBot") === true,
    retry: false,
    delay: Math.max(5, file.getCrawlDelay("ProdSpanBot") ?? 5),
  };
}
export function retryAfter(value: string | undefined) {
  const seconds =
    value && /^\d+$/.test(value)
      ? Number(value)
      : Date.parse(value ?? "")
        ? Math.ceil((Date.parse(value ?? "") - Date.now()) / 1000)
        : 900;
  return Math.min(604800, Math.max(60, seconds));
}
const robots = new Map<string, { expiry: number; response: SafeResponse }>();
const next = new Map<string, number>();
const locks = new Set<string>();
class Pause extends Error {
  constructor(
    readonly status: number,
    reason: string,
    readonly retry?: number,
  ) {
    super(reason);
  }
}
async function policy(url: URL) {
  if (/(^|\.)(g2\.com|capterra\.com|linkedin\.com|glassdoor\.com)$/i.test(url.hostname.replace(/\.$/, "")))
    throw new Pause(403, "manual_only");
  const key = url.origin;
  if (locks.has(key)) throw new Pause(429, "busy", 60);
  locks.add(key);
  try {
    const wait = (next.get(key) ?? 0) - Date.now();
    if (wait > 5000) throw new Pause(429, "crawl_delay", Math.ceil(wait / 1000));
    if (wait > 0) await delay(wait);
    let entry = robots.get(key);
    let fetched = false;
    if (!entry || entry.expiry < Date.now()) {
      const response = await safeRequest(key + "/robots.txt", {
        headers,
        maxBytes: 524288,
        timeoutMs: 10000,
        maxRedirects: 3,
      });
      fetched = true;
      next.set(key, Date.now() + 5000);
      entry = { response, expiry: Date.now() + 86400_000 };
      if ([200, 404, 410, 401, 403].includes(response.status)) robots.set(key, entry);
    }
    if (robots.size > 100) robots.delete(robots.keys().next().value!);
    const { response } = entry;
    const rules = robotsDecision(url, response.status, response.body.toString());
    if (!rules.allowed)
      throw new Pause(
        rules.retry ? 503 : 403,
        rules.retry ? "robots_unavailable" : "robots_blocked",
        rules.retry ? retryAfter(response.headers["retry-after"]) : undefined,
      );
    if (fetched) next.set(key, Date.now() + rules.delay * 1000);
    return rules;
  } finally {
    locks.delete(key);
  }
}
export async function crawl(input: CrawlInput): Promise<CrawlOutput> {
  const url = publicUrl(input.url);
  const active = new Set<string>();
  try {
    if (input.validateOnly) {
      await resolvePublic(url.hostname);
      await policy(url);
      return { status: 200, url: url.href };
    }
    const res = await safeRequest(url.href, {
      headers: {
        ...headers,
        ...(input.etag ? { "if-none-match": input.etag } : {}),
        ...(input.last_modified ? { "if-modified-since": input.last_modified } : {}),
      },
      maxRedirects: 5,
      beforeRequest: async (target) => {
        if (active.has(target.origin)) {
          locks.delete(target.origin);
          active.delete(target.origin);
        }
        const rules = await policy(target);
        if (locks.has(target.origin)) throw new Pause(429, "busy", 60);
        locks.add(target.origin);
        active.add(target.origin);
        const wait = Math.max(0, (next.get(target.origin) ?? 0) - Date.now());
        if (wait > 5000) throw new Pause(429, "crawl_delay", Math.ceil(wait / 1000));
        await delay(wait);
        next.set(target.origin, Date.now() + rules.delay * 1000);
      },
    });
    if (
      [401, 403].includes(res.status) ||
      /cf-chl-|g-recaptcha|hcaptcha|verify you are human|subscribe to continue/i.test(
        res.body.toString().slice(0, 100000),
      )
    )
      return { status: 403, url: res.url, reason: "manual_only" };
    return {
      url: res.url,
      status: res.status,
      body: res.status === 200 ? res.body.toString() : undefined,
      etag: res.headers.etag,
      last_modified: res.headers["last-modified"],
      retry_after: [429, 503].includes(res.status) ? retryAfter(res.headers["retry-after"]) : undefined,
    };
  } catch (error) {
    if (error instanceof Pause)
      return { status: error.status, reason: error.message, retry_after: error.retry, url: url.href };
    throw error;
  } finally {
    for (const origin of active) locks.delete(origin);
  }
}
export async function crawlerRpc<T>(base: string | undefined, body: object, signal?: AbortSignal): Promise<T> {
  // Personal workspaces run the same public-URL, redirect and robots checks in
  // the desktop utility process without opening an RPC listener.
  if (process.env.PRODSPAN_DESKTOP === "true" && base === "desktop:public-crawl") {
    return (await crawl(crawlSchema.parse(body))) as T;
  }
  const key = process.env.CRAWLER_RPC_SECRET;
  if (!base || !key || key.length < 24)
    throw Object.assign(new Error("Enable the crawler profile"), { statusCode: 503 });
  const res = await fetch(new URL("/v1/capture", base), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([AbortSignal.timeout(60000), signal]) : AbortSignal.timeout(60000),
    redirect: "error",
  });
  if (!res.ok) throw Object.assign(new Error("Crawler rejected request"), { statusCode: res.status });
  return (await res.json()) as T;
}
