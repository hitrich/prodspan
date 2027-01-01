import type { z } from "zod";
import { digest } from "../calculators/duration-model.js";
import { EvidenceCitationSchema } from "../schemas.js";
import { injected, sanitize } from "./injection-guard.js";
export type Citation = z.infer<typeof EvidenceCitationSchema>;
type Binding = Citation["authoritativeNumbers"][number];
export function cite(
  prefix: "sig" | "surf" | "cust" | "comp" | "ost" | "bet" | "calc" | "repo" | "mkt",
  sourceKind: Citation["sourceKind"],
  sourceId: string,
  sourceUri: string,
  excerpt: string,
  numbers: Binding[] = [],
  stalenessDays = 0,
): Citation {
  const hash = digest([sourceId, excerpt, numbers]);
  return EvidenceCitationSchema.parse({
    citationId:
      sourceId.startsWith("ev_calc_") || (prefix === "mkt" && /^ev_mkt_[a-z0-9]{8,24}$/.test(sourceId))
        ? sourceId
        : "ev_" + prefix + "_" + hash.slice(0, 12),
    sourceId,
    sourceUri,
    sourceKind,
    contentHash: hash,
    spanStart: null,
    spanEnd: null,
    queryRef: null,
    stalenessDays,
    excerpt: sanitize(excerpt).slice(0, 600),
    epistemicClass: prefix === "calc" ? "deterministic_computation" : "observed_fact",
    verificationStatus: stalenessDays > 30 ? "stale" : "verified",
    authoritativeNumbers: numbers,
  });
}
const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
function direction(s: string) {
  const up = /\b(improved|increased|doubled|spiked|grew|rose|exceeds|gained|jumped|up)\b/i.test(s);
  const down = /\b(dropped|decreased|fell|declined|lost|shr[aou]nk|down)\b/i.test(s);
  return up && down ? 2 : up ? 1 : down ? -1 : 0;
}
function numbers(s: string) {
  const text = s.replace(
    /\[\[ev_[\w-]+\]\]|\b(?:step|top)\s+\d+|95% CI|4 risks|\b(?:[23]D|2FA)\b|\b(?:D|P|EVAL-|v)\d+(?:\.\d+)*/gi,
    "",
  );
  return [
    ...text.matchAll(
      /(?<![\w.])([+-]?)(\$?)(\d[\d,]*(?:\.\d+)?)([kKmM](?![a-z]))?\s*(%|pts?\b|bps\b|ms\b|(?:working\s+)?days?\b|x\b|s\b|usd\b)?/gi,
    ),
  ].map(([, sign, dollar, num, scale, unit]) => {
    const suffix = unit?.toLowerCase();
    const amount =
      Number((sign ?? "") + (num ?? "").replaceAll(",", "")) *
      (scale?.toLowerCase() === "k" ? 1e3 : scale ? 1e6 : 1);
    if (dollar || suffix === "usd") return { unit: "usd", value: amount };
    if (suffix === "bps") return { unit: "pct", value: amount / 100 };
    if (suffix === "ms" || suffix === "s") return { unit: "ms", value: amount * (suffix === "s" ? 1000 : 1) };
    return {
      unit: suffix === "x" ? "ratio" : suffix && /days?$/.test(suffix) ? "days" : suffix ? "pct" : "count",
      value: amount,
    };
  });
}
export function verifyCitations(
  source: string,
  ledger: Citation[],
  subject?: string,
  requireCitation = false,
) {
  const byId = new Map(ledger.map((c) => [c.citationId, c]));
  const violations: string[] = [];
  let verified = 0,
    failed = 0;
  // A citation immediately after punctuation belongs to the preceding sentence.
  const chunks = sanitize(source)
    .replace(
      /([.!?])\s+((?:\[\[ev_[\w-]+\]\]\s*)+)/g,
      (_, stop: string, ids: string) => " " + ids.trim() + stop + " ",
    )
    .split(/(?<=[.!?])(?=\s)|\n/);
  const annotated = chunks.map((raw) => {
    const errors = new Set<string>();
    const proofs: Citation[] = [];
    const text = raw.replace(/\[\[(ev_[\w-]+)\]\]/g, (token, id: string) => {
      const c = byId.get(id);
      if (!c) {
        errors.add("PHANTOM_CITATION_ID");
        return "";
      }
      proofs.push(c);
      return token;
    });
    const prose = text.replace(/\[\[ev_[\w-]+\]\]/g, "");
    const heading = /^\s*#{1,4}\s+[^.!?]{1,100}$/.test(prose) && !/\d|["“”]/.test(prose);
    const epistemicLabel =
      /^\s*(?:(?:[-*•]|\d{1,3}[.)])\s*)?(?:\*\*)?(?:hypothesis|recommendation|question)\b/i.test(prose);
    if (requireCitation && !proofs.length && /[\p{L}\p{N}]/u.test(prose) && !heading && !epistemicLabel)
      errors.add("MISSING_CITATION");
    const subj = ledger
      .flatMap((c) => c.authoritativeNumbers)
      .filter((n) => clean(prose).includes(clean(n.entity)))
      .map((n) => n.entity);
    if (!subj.length && subject) subj.push(subject);
    const bindings = proofs.flatMap((c) => c.authoritativeNumbers);
    for (const metric of numbers(prose)) {
      const matches = bindings.filter((b) => {
        const exact = b.unit === "count" || b.unit === "days";
        const expected = b.unit === "bps" ? b.value / 100 : b.value;
        return (
          (b.unit === "bps" ? "pct" : b.unit) === metric.unit &&
          Math.abs(Math.abs(metric.value) - Math.abs(expected)) <= (exact ? 0 : Math.abs(expected) * 0.01)
        );
      });
      if (!matches.length) errors.add(proofs.length ? "NUMERIC_MISMATCH" : "UNGROUNDED_NUMERIC_CLAIM");
      else if (!subj.length || !subj.every((s) => matches.some((m) => m.entity === s)))
        errors.add("ENTITY_ATTRIBUTION_MISMATCH");
      else if (
        !matches.some((m) => {
          const polarity = direction(prose);
          const isDelta = /delta|change|diff|lift|growth/i.test(m.label);
          const coherent = !polarity || (isDelta && Math.sign(m.value) === polarity);
          return (
            coherent &&
            (Math.sign(m.value) === Math.sign(metric.value) || (metric.value > 0 && polarity === -1))
          );
        })
      )
        errors.add("DIRECTIONAL_ENTAILMENT_FAIL");
    }
    for (const [, quote] of prose.matchAll(/["“]([^"”\n]+)["”]/g)) {
      if (
        quote &&
        quote.split(/\s+/).length >= 6 &&
        !proofs.some((c) => clean(c.excerpt).includes(clean(quote)))
      )
        errors.add("UNMATCHED_VERBATIM_QUOTE");
    }
    if (errors.size) {
      failed++;
      violations.push(...errors);
      return (
        text +
        (/\b(target|projected|predict|forecast)\b/i.test(prose)
          ? " [Projected Target — Unverified Hypothesis]"
          : " [Hypothesis — Unverified]")
      );
    }
    if (proofs.length) verified++;
    return text;
  });
  return {
    verifiedCount: verified,
    unverifiedCount: failed,
    violations,
    annotatedMarkdown: annotated.join("\n").trim(),
    citationPrecision: verified + failed ? verified / (verified + failed) : 0,
    groundingVerdict: failed || !verified ? "partially_grounded" : "grounded",
  };
}
// An authentic citation does not guarantee that the model copied the risk
// levels correctly. Compare explicit ratings against the card being shown.
export function contradictsRatings(text: string, risks: unknown) {
  if (!risks || typeof risks !== "object") return false;
  const levels = new Map(
    Object.entries(risks).flatMap(([name, value]) =>
      value && typeof value.level === "string" ? [[name, value.level] as const] : [],
    ),
  );
  if (!levels.size) return false;
  const same = /\ball (?:four )?(?:risks? )?(?:are |rated |are rated )?(low|medium|high|unvalidated)\b/i.exec(
    text,
  );
  if (same && [...levels.values()].some((level) => level !== same[1]?.toLowerCase())) return true;
  for (const match of text
    .toLowerCase()
    .matchAll(
      /\b(value|usability|viability|feasibility)(?: risk)?(?: is|:| at| rated| is rated)? (low|medium|high|unvalidated)\b|\b(low|medium|high|unvalidated)[ -](value|usability|viability|feasibility) risk\b/g,
    )) {
    const recorded = levels.get(match[1] ?? match[4]!);
    if (recorded && recorded !== (match[2] ?? match[3])) return true;
  }
  return false;
}

export function reconcileCard(
  input: Record<string, unknown>,
  authoritative: Record<string, unknown>,
  ledger: Citation[],
) {
  let verified = true;
  const result: Record<string, unknown> = { ...input };
  const violations: string[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (v && typeof v === "object" && k !== "citationIds") {
      const nested = reconcileCard(
        v as Record<string, unknown>,
        (authoritative[k] ?? {}) as Record<string, unknown>,
        ledger,
      );
      result[k] = Array.isArray(v) ? Object.values(nested.payload) : nested.payload;
      violations.push(...nested.violations);
      if (!nested.verified) verified = false;
    }
    if (typeof v === "number" && authoritative[k] !== v) {
      violations.push("CARD_MATH_DRIFT");
      if (typeof authoritative[k] === "number") result[k] = authoritative[k];
      else verified = false;
    }
    if (k === "citationIds" && Array.isArray(v) && v.some((id) => !ledger.find((c) => c.citationId === id))) {
      violations.push("PHANTOM_CITATION_ID");
      verified = false;
    }
  }
  return { verified, payload: result, violations };
}
export function abstentionGate(s: {
  signals: number;
  accounts: number;
  gini?: number;
  maxShare?: number;
  p?: number;
  ageDays?: number;
  conflict?: boolean;
  qualitative?: boolean;
}) {
  if (!s.signals && !s.accounts) return "ZERO_EVIDENCE";
  if ((s.ageDays ?? 0) > 30) return "STALE_SNAPSHOT";
  if (s.conflict) return "CONTRADICTORY_SIGNALS";
  if ((s.p ?? 0) > 0.05) return "NOT_STAT_SIGNIFICANT";
  if ((s.gini ?? 0) >= 0.7 || (s.qualitative && (s.maxShare ?? 0) >= 0.6)) return "SINGLE_ACCOUNT_BIAS";
  if (s.qualitative ? s.accounts < 3 : s.signals < 30) return "SMALL_SAMPLE_SIZE";
  return null;
}

const bareEvidenceId = /\bev_[a-z0-9]+_[a-z0-9_-]{4,}\b/gi;

/**
 * Verifies an AI answer produced in product/site-context or general advisory mode
 * (when customer report volume is sparse or zero).
 * Strictly forbids phantom [[ev_*]] / bare ev_* IDs, prompt injection directives,
 * sycophantic openers (IRON-04), empty output, and numeric/quote drift on any line
 * that does cite a real ledger evidence ID.
 */
export function verifyAdvisoryAnswer(source: string, ledger: Citation[]) {
  const cleaned = sanitize(source);
  const violations: string[] = [];
  if (injected(source) || injected(cleaned)) violations.push("UNTRUSTED_INSTRUCTIONS");
  if (/^(great|awesome|exciting|brilliant)\s+idea\b/i.test(cleaned.trim()))
    violations.push("IRON-04 unsafe opener");

  const byId = new Map(ledger.map((c) => [c.citationId, c]));
  for (const match of cleaned.matchAll(/\[\[(ev_[\w-]+)\]\]/g)) {
    const cid = match[1];
    if (!cid || !byId.has(cid)) violations.push("PHANTOM_CITATION_ID");
  }
  for (const match of cleaned.matchAll(bareEvidenceId)) {
    const cid = match[0];
    if (cid && !byId.has(cid)) violations.push("PHANTOM_CITATION_ID");
  }

  const visibleText = cleaned.replace(/\[\[ev_[\w-]+\]\]/g, "");
  if (!/\p{L}/u.test(visibleText)) violations.push("EMPTY_ANSWER");

  let verifiedCount = 0;
  let unverifiedCount = 0;
  for (const line of cleaned.split("\n")) {
    const tokens = [...line.matchAll(/\[\[(ev_[\w-]+)\]\]/g)].map((m) => m[1]!).filter(Boolean);
    if (!tokens.length) continue;
    const citedRecords = tokens.map((id) => byId.get(id)).filter((c): c is Citation => !!c);
    if (
      citedRecords.length === tokens.length &&
      citedRecords.every((c) => c.sourceKind === "product_website")
    ) {
      const prose = line.replace(/\[\[ev_[\w-]+\]\]/g, "");
      const lineErrors = new Set<string>();
      const allowedNumbers = [
        ...citedRecords.flatMap((c) =>
          c.authoritativeNumbers.map((b) => ({
            unit: b.unit === "bps" ? "pct" : b.unit,
            value: b.unit === "bps" ? b.value / 100 : b.value,
          })),
        ),
        ...citedRecords.flatMap((c) => numbers(c.excerpt)),
      ];
      for (const metric of numbers(prose)) {
        const matched = allowedNumbers.some((allowed) => {
          const exact = allowed.unit === "count" || allowed.unit === "days";
          return (
            allowed.unit === metric.unit &&
            Math.abs(Math.abs(metric.value) - Math.abs(allowed.value)) <=
              (exact ? 0 : Math.abs(allowed.value) * 0.01)
          );
        });
        if (!matched) lineErrors.add("NUMERIC_MISMATCH");
      }
      for (const [, quote] of prose.matchAll(/["“]([^"”\n]+)["”]/g)) {
        if (
          quote &&
          quote.split(/\s+/).length >= 6 &&
          !citedRecords.some((c) => clean(c.excerpt).includes(clean(quote)))
        ) {
          lineErrors.add("UNMATCHED_VERBATIM_QUOTE");
        }
      }
      if (lineErrors.size) {
        unverifiedCount++;
        violations.push(...lineErrors);
      } else {
        verifiedCount++;
      }
      continue;
    }
    const report = verifyCitations(line, ledger, undefined, false);
    verifiedCount += report.verifiedCount;
    unverifiedCount += report.unverifiedCount;
    violations.push(...report.violations);
  }

  const uniqueViolations = [...new Set(violations)];
  const totalFailed = uniqueViolations.length ? Math.max(1, unverifiedCount) : unverifiedCount;
  return {
    ok: uniqueViolations.length === 0,
    violations: uniqueViolations,
    annotatedMarkdown: cleaned,
    verifiedCount,
    unverifiedCount: totalFailed,
    citationPrecision: verifiedCount + totalFailed ? verifiedCount / (verifiedCount + totalFailed) : 1,
  };
}
