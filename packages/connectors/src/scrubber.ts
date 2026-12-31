import { createHash, createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { OpenProductSignalV1 as Signal } from "@prodspan/sdk";

export const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const sensitive =
  /passw(?:ord|d)|secret|authorization|cookie|api[._-]?key|private[._-]?key|credit[._-]?card|card[._-]?number|cvv|ssn|tax[._-]?id|(^|[_.-])token($|[_.-])/i;
const secrets =
  /AKIA[0-9A-Z]{16}|gh[pousr]_[\w]{24,}|[rs]k_(?:live|test)_\w{16,}|sk-[\w-]{20,}|xox[baprs]-[\w-]{10,}|ps_(?:ing|qry|mcp|adm|brg)_[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|Bearer\s+\S+|https?:\/\/[^\s/]{1,256}:[^\s/]{1,256}@|(?:password|api[_-]?key|token|secret|access_key)\s*[=:]\s*\S+/gi;
function luhn(s: string) {
  let sum = 0,
    odd = false;
  for (const digit of [...s].reverse()) {
    const n = Number(digit) * (odd ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
    odd = !odd;
  }
  return sum % 10 === 0;
}
function hash(workspace: string, raw: string) {
  const salt =
    process.env.PRODSPAN_PII_SALT || process.env.PRODSPAN_VAULT_KEY || process.env.PRODSPAN_SESSION_SECRET;
  if (!salt && process.env.PRODSPAN_DEMO !== "true" && process.env.NODE_ENV === "production")
    throw new Error("Configure PRODSPAN_PII_SALT");
  return createHmac("sha256", salt || "local-development")
    .update(workspace + "\0" + raw.toLowerCase())
    .digest("hex");
}
export function scrubText(raw: string, workspace: string, flags = new Set<string>()) {
  // Plain labels, segment names and most schema keys contain no delimiters,
  // credentials, email addresses or digits. Avoid eight regex replacements each.
  if (raw.length < 16 && /^[A-Za-z_]+$/.test(raw)) return raw;
  const mark = (kind: string) => {
    flags.add(kind);
    return "[REDACTED_" + kind.toUpperCase() + "]";
  };
  return raw
    .replaceAll("\0", "")
    .replace(secrets, () => mark("secret"))
    .replace(/[\w.%+-]{1,128}@[\w.-]{1,253}\.[a-z]{2,64}\b/gi, (v) => {
      flags.add("email");
      return "[EMAIL_" + hash(workspace, v).slice(0, 6) + "]";
    })
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, (v) => (luhn(v.replace(/\D/g, "")) ? mark("card") : v))
    .replace(/\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g, () => mark("ssn"))
    .replace(/\+\d[\d ().-]{8,22}\d|\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g, () => mark("phone"))
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b|(?<!\w)[a-f\d:]{2,45}(?!\w)/gi, (v) => (isIP(v) ? mark("ip") : v));
}
export function scrub(s: Signal, workspace: string, inPlace = false): Signal {
  const flags = new Set<string>();
  const clean = (value: string) => scrubText(value, workspace, flags);
  const out = inPlace ? s : structuredClone(s);
  out.workspace_id = workspace;
  const rawId = s.attributes.user_id ?? s.attributes["enduser.id"];
  if (rawId) {
    out.actor.user_id_hash = "usr_" + hash(workspace, rawId).slice(0, 32);
    flags.add("user");
  }
  function visit(x: Record<string, unknown>) {
    for (const [key, value] of Object.entries(x)) {
      if (
        sensitive.test(key) ||
        key === "user_id" ||
        key === "enduser.id" ||
        ["__proto__", "constructor", "prototype"].includes(key) ||
        clean(key) !== key
      ) {
        delete x[key];
        flags.add("sensitive_key");
        continue;
      }
      if (
        (x === out.context && (key === "trace_id" || key === "span_id")) ||
        (x === out.actor && key === "user_id_hash")
      )
        continue;
      if (typeof value === "string") x[key] = clean(value);
      else if (value && typeof value === "object") visit(value as Record<string, unknown>);
    }
  }
  for (const group of [
    out.actor,
    out.classification,
    out.context,
    out.ai_telemetry,
    out.attributes,
    out.metrics,
    out.provenance,
  ])
    if (group) visit(group);
  out.title = clean(out.title);
  if (out.body) out.body = clean(out.body);
  if (out.release_version) out.release_version = clean(out.release_version);
  if (out.idempotency_key) out.idempotency_key = sha(out.idempotency_key);
  out.provenance = {
    ...out.provenance,
    trust_zone: "untrusted_external_data",
    redacted_types: [...flags],
    pii_redacted: true,
  };
  return out;
}
