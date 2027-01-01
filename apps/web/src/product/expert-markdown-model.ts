import { safeExternalHttpsUrl } from "../core/surface-website";
import { answerText } from "./answer-text";
import { type Row, rec, safePath, str } from "./safe-path";

export type InlineCitation = {
  id: string;
  index: number;
  label: string;
  excerpt: string;
  href: string;
};

export type MarkdownBlock =
  | { kind: "heading"; level: 4 | 5; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "blockquote"; lines: string[] }
  | { kind: "code"; lang: string; code: string };

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "cite"; citation: InlineCitation }
  | { kind: "internal_link"; label: string; href: string }
  | { kind: "external_link"; label: string; href: string }
  | { kind: "bold"; children: InlineToken[] }
  | { kind: "italic"; children: InlineToken[] };

const sourceKindNames: Record<string, string> = {
  clickhouse_query: "Product activity",
  product_signal: "Customer report",
  ai_eval_trace: "AI performance",
  clustered_issue: "Reported issue",
  competitor_snapshot: "Competitor update",
  competitor_diff: "Competitor change",
  capability_cell: "Feature comparison",
  metric_node: "Product metric",
  spec_document: "Product brief",
  decision_log: "Product decision",
  market_opportunity: "Market research",
  pivot_analysis: "Product traction",
  gtm_launch_blueprint: "Launch plan",
  repo_code_span: "Project files",
  product_website: "Product website",
};

export function resolveCitation(
  id: string,
  refs: Row | undefined,
  order: Map<string, number>,
): InlineCitation | null {
  if (!refs) return null;
  const raw = refs[id];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = rec(raw);
  const status = entry.verificationStatus ?? entry.verification_status;
  if (status === "unverified_stripped") return null;
  const kind = str(entry.sourceKind ?? entry.source_kind);
  const label = sourceKindNames[kind] ?? (kind ? kind.replaceAll("_", " ") : "Source");
  const excerpt = answerText(entry.excerpt ?? entry.excerptRedacted ?? entry.excerpt_redacted ?? entry.label);
  const uri = str(entry.sourceUri ?? entry.source_uri ?? entry.href);
  const href = safePath(uri) ? uri : "";
  let index = order.get(id);
  if (index === undefined) {
    index = order.size + 1;
    order.set(id, index);
  }
  return { id, index, label, excerpt, href };
}

/**
 * Parses Markdown into structured blocks without ever interpreting raw HTML.
 */
export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const fence = /^(`{3,}|~{3,})([\w-]*)\s*$/.exec(trimmed);
    if (fence) {
      const marker = fence[1]![0]!;
      const len = fence[1]!.length;
      const lang = fence[2] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const candidate = lines[i]!.trim();
        if (
          candidate.startsWith(marker.repeat(len)) &&
          new RegExp(`^${marker}{${len},}\\s*$`).test(candidate)
        ) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]!);
        i += 1;
      }
      blocks.push({ kind: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (heading) {
      const depth = heading[1]!.length;
      blocks.push({ kind: "heading", level: depth <= 2 ? 4 : 5, text: heading[2]! });
      i += 1;
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      i += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quoted: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!.trim())) {
        const content = lines[i]!.trim().replace(/^>\s?/, "");
        if (content) quoted.push(content);
        i += 1;
      }
      if (quoted.length) blocks.push({ kind: "blockquote", lines: quoted });
      continue;
    }

    if (/^\s*[-*•]\s+(.+)$/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = /^\s*[-*•]\s+(.+)$/.exec(lines[i]!);
        if (!match) break;
        items.push(match[1]!.trim());
        i += 1;
      }
      if (items.length) blocks.push({ kind: "ul", items });
      continue;
    }

    if (/^\s*\d{1,3}[.)]\s+(.+)$/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = /^\s*\d{1,3}[.)]\s+(.+)$/.exec(lines[i]!);
        if (!match) break;
        items.push(match[1]!.trim());
        i += 1;
      }
      if (items.length) blocks.push({ kind: "ol", items });
      continue;
    }

    const para: string[] = [];
    while (i < lines.length) {
      const current = lines[i]!;
      const t = current.trim();
      if (
        !t ||
        /^(`{3,}|~{3,})/.test(t) ||
        /^#{1,6}\s+/.test(t) ||
        /^(?:---+|\*\*\*+|___+)$/.test(t) ||
        /^>\s?/.test(t) ||
        /^\s*[-*•]\s+/.test(current) ||
        /^\s*\d{1,3}[.)]\s+/.test(current)
      ) {
        break;
      }
      para.push(t);
      i += 1;
    }
    if (para.length) blocks.push({ kind: "paragraph", text: para.join(" ") });
  }

  return blocks;
}

function cleanPlainSegment(segment: string): string {
  const cleaned = segment
    .replace(/\b(?:ev_[\w-]+|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{32,64})\b/gi, "")
    .replace(/\(\s*\)|\[\s*\]/g, "");
  return (cleaned !== segment ? cleaned.replace(/[ \t]+(?=[.,!?;])/g, "") : cleaned).replace(
    /[ \t]{2,}/g,
    " ",
  );
}

const INLINE_TOKEN_SOURCE =
  "(`[^`\\n]+`)|(\\[\\[\\s*(ev_[\\w-]+)\\s*\\]\\])|(\\[([^\\]\\n]+)\\]\\(([^)\\n]+)\\))|(\\*\\*([^*\\n]+)\\*\\*)|(\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*)";

/**
 * Tokenizes a single Markdown line into strictly safe inline AST nodes.
 * Never interprets HTML tags and neutralizes all unsafe link schemes
 * (`javascript:`, `vbscript:`, `data:`, `http:`, private/local URLs) to plain text.
 */
export function tokenizeInline(
  text: string,
  refs?: Row,
  order: Map<string, number> = new Map(),
  depth = 0,
): InlineToken[] {
  const tokens: InlineToken[] = [];
  const tokenRe = new RegExp(INLINE_TOKEN_SOURCE, "g");
  let lastIndex = 0;
  let strippedPreviousToken = false;

  const trimPriorSpace = () => {
    const prev = tokens.at(-1);
    if (prev?.kind === "text") {
      prev.text = prev.text.replace(/[ \t]+$/, "");
      if (!prev.text) tokens.pop();
    }
  };

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      let plain = cleanPlainSegment(text.slice(lastIndex, match.index));
      if (strippedPreviousToken) {
        if (/^[.,!?;:]/.test(plain)) trimPriorSpace();
        else if (
          /^[ \t]+/.test(plain) &&
          tokens.at(-1)?.kind === "text" &&
          /[ \t]$/.test((tokens.at(-1) as { kind: "text"; text: string }).text)
        ) {
          plain = plain.replace(/^[ \t]+/, "");
        }
      }
      if (plain) tokens.push({ kind: "text", text: plain });
    }
    strippedPreviousToken = false;

    if (match[1]) {
      tokens.push({ kind: "code", text: match[1].slice(1, -1) });
    } else if (match[2] && match[3]) {
      const citation = resolveCitation(match[3], refs, order);
      if (citation) {
        tokens.push({ kind: "cite", citation });
      } else {
        strippedPreviousToken = true;
      }
    } else if (match[4] && match[5] && match[6]) {
      const label = cleanPlainSegment(match[5]).trim() || match[5].trim();
      const target = match[6].trim();
      const safeExternal = safeExternalHttpsUrl(target);
      if (safePath(target)) {
        tokens.push({ kind: "internal_link", label, href: target });
      } else if (safeExternal) {
        tokens.push({ kind: "external_link", label, href: safeExternal });
      } else {
        tokens.push({ kind: "text", text: label });
      }
    } else if (match[7] && match[8]) {
      const children =
        depth < 2
          ? tokenizeInline(match[8], refs, order, depth + 1)
          : [{ kind: "text" as const, text: cleanPlainSegment(match[8]) }];
      tokens.push({ kind: "bold", children });
    } else if (match[9] && match[10]) {
      const children =
        depth < 2
          ? tokenizeInline(match[10], refs, order, depth + 1)
          : [{ kind: "text" as const, text: cleanPlainSegment(match[10]) }];
      tokens.push({ kind: "italic", children });
    }

    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    let tail = cleanPlainSegment(text.slice(lastIndex));
    if (strippedPreviousToken) {
      if (/^[.,!?;:]/.test(tail)) trimPriorSpace();
      else if (
        /^[ \t]+/.test(tail) &&
        tokens.at(-1)?.kind === "text" &&
        /[ \t]$/.test((tokens.at(-1) as { kind: "text"; text: string }).text)
      ) {
        tail = tail.replace(/^[ \t]+/, "");
      }
    }
    if (tail) tokens.push({ kind: "text", text: tail });
  }

  return tokens;
}
