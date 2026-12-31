import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";

export class EgressError extends Error {
  readonly statusCode = 422;
  readonly code = "UNSAFE_DESTINATION";
}
export function isPublicIp(address: string) {
  if (!isIP(address) || address.includes("%")) return false;
  const ip = ipaddr.parse(address);
  if (ip.range() !== "unicast") return false;
  if (ip.kind() === "ipv6") {
    // Only global unicast. Exclude transition, documentation and special-purpose ranges.
    const bytes = ip.toByteArray();
    if ((bytes[0]! & 0xe0) !== 0x20) return false;
    if (bytes[0] === 0x20 && bytes[1] === 1 && bytes[2]! < 2) return false;
    if (bytes[0] === 0x20 && bytes[1] === 2) return false;
    if (bytes[0] === 0x3f && bytes[1] === 0xff) return false;
  }
  return true;
}
export function publicUrl(raw: string) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password ||
    !host ||
    host.includes("%") ||
    /(^|\.)(localhost|local|internal|home|lan|onion)$/i.test(host) ||
    (isIP(host) ? !isPublicIp(host) : !host.includes("."))
  )
    throw new EgressError("Only public HTTP(S) origins on standard ports are allowed");
  url.hash = "";
  return url;
}
export async function resolvePublic(host: string, resolve = lookup) {
  const name = host.replace(/^\[|\]$/g, "");
  const records = isIP(name)
    ? [{ address: name, family: isIP(name) }]
    : await resolve(name, { all: true, verbatim: true });
  if (!records.length || records.some((r) => !isPublicIp(r.address)))
    throw new EgressError("Destination includes a restricted address");
  return records[0]!;
}
export type SafeResponse = { status: number; headers: http.IncomingHttpHeaders; body: Buffer; url: string };
export type SafeRequest = {
  method?: "GET" | "POST" | "PATCH";
  headers?: Record<string, string>;
  body?: string;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  beforeRequest?: (url: URL) => Promise<void>;
};
/** Resolve once, reject mixed public/private answers and connect directly to the
 * selected IP. The original hostname remains the TLS identity and Host header. */
export async function safeRequest(raw: string, options: SafeRequest = {}): Promise<SafeResponse> {
  let url = publicUrl(raw);
  const redirects = Math.min(options.maxRedirects ?? 0, 5);
  for (let i = 0; ; i++) {
    await options.beforeRequest?.(url);
    const target = await resolvePublic(url.hostname);
    const result = await new Promise<SafeResponse>((resolve, reject) => {
      const request = url.protocol === "https:" ? https.request : http.request;
      const req = request(
        {
          protocol: url.protocol,
          hostname: target.address,
          family: target.family,
          servername: isIP(url.hostname.replace(/^\[|\]$/g, "")) ? undefined : url.hostname,
          path: url.pathname + url.search,
          method: options.method ?? "GET",
          agent: false,
          signal: AbortSignal.timeout(options.timeoutMs ?? 15000),
          headers: { ...options.headers, host: url.host, "accept-encoding": "identity" },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on("data", (data: Buffer) => {
            bytes += data.length;
            if (bytes > (options.maxBytes ?? 5242880)) {
              res.destroy(new Error("Response exceeds byte limit"));
              return;
            }
            chunks.push(data);
          });
          res.on("error", reject);
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              url: url.href,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(options.body);
    });
    if (![301, 302, 303, 307, 308].includes(result.status) || !result.headers.location) return result;
    if (i >= redirects || (options.method && options.method !== "GET"))
      throw new EgressError("Redirect refused");
    const next = publicUrl(new URL(result.headers.location, url).href);
    if (
      next.origin !== url.origin &&
      (options.headers?.authorization ||
        options.headers?.Authorization ||
        (url.protocol === "https:" && next.protocol !== "https:"))
    )
      throw new EgressError("Unsafe redirect");
    url = next;
  }
}
