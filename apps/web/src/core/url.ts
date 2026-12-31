import type { Patch } from "../shared";
export function patched(params: URLSearchParams, patch: Patch) {
  const next = new URLSearchParams(params);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === "") next.delete(k);
    else next.set(k, String(v));
  }
  if (next.has("to") && next.get("to") !== "now" && next.get("live") === "1") next.set("live", "0");
  if (patch.tab !== undefined && patch.tab !== "waterfall" && patch.step === undefined) next.delete("step");
  if (patch.drawer === null) {
    next.delete("step");
    next.delete("playbook");
  }
  return next;
}
export const sticky = [
  "sample",
  "from",
  "to",
  "tz",
  "compare",
  "pin",
  "density",
  "theme",
  "aiDiffs",
  "copilot",
  "threadId",
  "cw",
  "ctx",
  "lens",
  "live",
];
export function destination(href: string, params: URLSearchParams, patch: Patch = {}) {
  const url = new URL(href, "https://prodspan.invalid");
  if (!href.startsWith("/") || url.origin !== "https://prodspan.invalid")
    throw new Error("Only workspace routes are supported");
  const next = url.searchParams;
  for (const key of sticky) if (params.has(key) && !next.has(key)) next.set(key, params.get(key) ?? "");
  const search = patched(next, patch);
  return url.pathname + (search.size ? "?" + search : "");
}
export function epoch(raw: string | null, now = Date.now()) {
  if (!raw || raw === "now") return now;
  const rel = /^now-(\d+)([mhdw])$/.exec(raw);
  const ms = rel
    ? now - Number(rel[1]) * ({ m: 60000, h: 3600000, d: 86400000, w: 604800000 }[rel[2] ?? ""] ?? 0)
    : /^\d+$/.test(raw)
      ? Number(raw)
      : Date.parse(raw);
  return Number.isFinite(ms) && Math.abs(ms) < 8640000000000000 ? ms : now;
}
export function defaultFrom(path = typeof window === "undefined" ? "" : window.location.pathname) {
  return path === "/signals" ? "now-24h" : "now-7d";
}
export function absoluteRange(params: URLSearchParams, now = Date.now()) {
  return {
    from: new Date(epoch(params.get("from") || defaultFrom(), now)).toISOString(),
    to: new Date(epoch(params.get("to"), now)).toISOString(),
  };
}
export function interval(params: URLSearchParams) {
  return new URLSearchParams({ from: params.get("from") || defaultFrom(), to: params.get("to") || "now" });
}
export function pins(params: URLSearchParams) {
  return (params.get("pin") ?? "")
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
}
export function effectiveQuery(params: URLSearchParams) {
  const clauses = pins(params);
  const q = params.get("q");
  if (q && !clauses.includes(q)) clauses.push(clauses.length ? "(" + q + ")" : q);
  return clauses.join(" AND ");
}
export function fieldOf(clause: string) {
  return /^\s*([\w.]+)\s*(?:!=|=|:|>|<)/.exec(clause)?.[1];
}
export function conflicts(params: URLSearchParams, incoming: string) {
  return pins(params).filter((p) => {
    const field = fieldOf(p);
    return (
      field &&
      new RegExp("(?:^|[ (])" + field.replaceAll(".", "\\.") + "\\s*(?:!=|=|:|>|<)").test(incoming) &&
      !incoming.includes(p)
    );
  });
}
export function quoteValue(value: string) {
  return /^[\w.-]+$/.test(value) ? value : JSON.stringify(value);
}

export const viewKeys = [
  "mode",
  "pin",
  "from",
  "to",
  "tz",
  "stack",
  "triage",
  "triageGroup",
  "cols",
  "widths",
  "sort",
  "facets",
  "compare",
  "hiddenSeries",
  "chart",
  "density",
  "health",
] as const;
export function viewConfig(params: URLSearchParams) {
  return Object.fromEntries(viewKeys.flatMap((k) => (params.has(k) ? [[k, params.get(k)!]] : []))) as Record<
    string,
    string
  >;
}
export function viewPatch(view: import("./models").SavedView): Patch {
  const cfg = view.view_config || {};
  const fields: Patch = { view: view.id, q: view.pql_query || null, live: 0 };
  for (const k of viewKeys) {
    const v = cfg[k];
    if (typeof v === "string" || typeof v === "number") fields[k] = v;
  }
  if (!fields.from && cfg.range && /^\d+[mhdw]$/.test(cfg.range)) fields.from = "now-" + cfg.range;
  return fields;
}
export function expandedIssue(params: URLSearchParams, path: string) {
  const origin = new URLSearchParams(params);
  for (const key of ["copilot", "threadId", "ctx", "returnTo"]) origin.delete(key);
  return {
    from: params.get("from") ?? (path === "/signals" ? defaultFrom(path) : null),
    tab: params.get("tab"),
    step: params.get("step"),
    playbook: params.get("playbook"),
    returnTo: path + "?" + origin,
  };
}
export function returnLocation(value: string | null) {
  if (!value || !/^\/(signals|overview|surfaces)(?:\?|$)/.test(value)) return "/signals";
  const url = new URL(value, "https://prodspan.invalid");
  return url.origin === "https://prodspan.invalid" ? url.pathname + url.search : "/signals";
}
export function allowLetters() {
  return typeof window === "undefined" || localStorage.getItem("prodspan.shortcuts") !== "off";
}
