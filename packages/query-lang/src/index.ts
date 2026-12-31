export * from "./rules.js";
export * from "./reliability.js";

export const FACETS = [
  "friction",
  "feedback",
  "eval_fail",
  "margin_spike",
  "churn",
  "adoption",
  "latency_cls",
  "competitor_mention",
  "release_event",
  "distribution",
];
export const SIGNALS = [
  "funnel_dropoff",
  "rage_click",
  "ux_friction",
  "ai_eval_regression",
  "latency_cls_spike",
  "token_cogs_bleed",
  "feature_adoption",
  "support_ticket",
  "user_interview",
  "churn_reason",
  "sales_objection",
  "competitor_mention",
  "github_issue",
  "linear_issue",
  "nps_csat_feedback",
  "community_post",
  "release_event",
  "gtm_campaign_metric",
  "acquisition_funnel_drop",
  "viral_referral_event",
];
const severity = ["info", "low", "medium", "high", "critical"];
const statuses = [
  "new",
  "triaging",
  "confirmed",
  "promoted_to_opportunity",
  "routed_to_quick_fix",
  "monitoring",
  "resolved",
  "wont_fix",
  "regressed",
  "open",
  "triaged",
  "linked",
  "ignored",
];
export const FIELD_REGISTRY: Readonly<Record<string, string>> = Object.freeze({
  surface: "surface_slug",
  surface_id: "surface_id",
  type: "facet_type",
  signal: "signal_type",
  modality: "modality",
  severity: "severity",
  status: "status",
  source: "source",
  arr: "account_arr_usd",
  segment: "user_segment",
  account: "account_id",
  user: "user_id",
  competitor: "competitor_mentions",
  release: "release_sha",
  sentiment: "sentiment_score",
  friction: "friction_category",
  funnel_step: "funnel_step",
  issue: "issue_id",
  ai_cost: "cost_usd",
  latency_ms: "latency_ms",
  eval_pass: "eval_passed",
  model: "attributes['gen_ai.request.model']",
  trace: "trace_id",
  session: "session_id",
  cls_score: "cls_score",
  id: "signal_id",
});
const aliases: Record<string, string> = {
  surface_slug: "surface",
  facet: "type",
  facet_type: "type",
  signal_type: "signal",
  account_arr: "arr",
  account_arr_usd: "arr",
  source_connector: "source",
  user_segment: "segment",
  account_id: "account",
  user_id: "user",
  actor_id_hash: "user",
  release_sha: "release",
  friction_category: "friction",
  clustered_issue_id: "issue",
  issue_id: "issue",
  cost_usd: "ai_cost",
  token_cost: "ai_cost",
  eval_passed: "eval_pass",
  model_id: "model",
  model_name: "model",
  trace_id: "trace",
  signal_id: "id",
};
const enums: Record<string, string[]> = {
  type: [...FACETS, ...SIGNALS],
  signal: SIGNALS,
  modality: ["quantitative", "qualitative"],
  severity,
  status: statuses,
};
const dynamic = /^(attr|metric|num)\.([A-Za-z0-9_][\w.-]{0,63})$/;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const numberFields = ["latency_ms", "arr", "ai_cost", "sentiment", "cls_score"];
const isNumeric = (field: string) => numberFields.includes(field) || /^(metric|num)\./.test(field);
export class PqlError extends Error {
  readonly statusCode = 400;
  readonly code = "INVALID_PQL";
  constructor(
    message: string,
    readonly offset = 0,
  ) {
    super(message);
  }
}
export type FilterPill = {
  id: string;
  kind: "field" | "text" | "set" | "range" | "exists" | "expr";
  field: string;
  op: string;
  value: string;
  values: string[];
  negated: boolean;
  rawPql: string;
  pinned: boolean;
  disabled: boolean;
};
export type Ast =
  { kind: "and" | "or"; children: Ast[] } | { kind: "not"; child: Ast } | { kind: "leaf"; pill: FilterPill };
type Token = { kind: "bare" | "quoted" | "regex" | "op"; value: string; offset: number };
function tokenize(input: string) {
  if (input.length > 8192 || /[\0-\x08\x0B\x0C\x0E-\x1F]/.test(input))
    throw new PqlError("Invalid input length or control character");
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const offset = i,
      c = input.charAt(i++);
    if (/\s/.test(c)) continue;
    if (c === '"' || c === "'" || c === "/") {
      let value = "";
      while (i < input.length && input.charAt(i) !== c) {
        let s = input.charAt(i++);
        if (s === "\\") {
          const next = input.charAt(i++);
          s = next === c || next === "\\" ? next : "\\" + next;
        }
        value += s;
      }
      if (input.charAt(i++) !== c) throw new PqlError("Unterminated literal", offset);
      tokens.push({ kind: c === "/" ? "regex" : "quoted", value, offset });
      continue;
    }
    const op = input.slice(offset, offset + 2);
    if (["..", "!=", "!~", ">=", "<="].includes(op)) {
      i++;
      tokens.push({ kind: "op", value: op, offset });
      continue;
    }
    if ("():[],|><=~-".includes(c)) {
      tokens.push({ kind: "op", value: c, offset });
      continue;
    }
    if (c === "!" || c === ";") throw new PqlError("Unexpected operator", offset);
    while (
      i < input.length &&
      !/[\s"'/():\[\],|><=~!;]/.test(input.charAt(i)) &&
      input.slice(i, i + 2) !== ".."
    )
      i++;
    const value = input.slice(offset, i);
    tokens.push({ kind: /^(AND|OR|NOT)$/.test(value) ? "op" : "bare", value, offset });
  }
  return tokens;
}
function numeric(field: string, value: string) {
  const match = /^(-?\d+(?:\.\d+)?)([kKmM]|ms|s|%)?$/.exec(value);
  if (!match) throw new PqlError("Expected numeric value for " + field);
  const suffix = match[2]?.toLowerCase();
  if ((suffix === "s" || suffix === "ms") && field !== "latency_ms")
    throw new PqlError("Unexpected time unit");
  const n =
    Number(match[1]) *
    (suffix === "k" || suffix === "s" ? 1000 : suffix === "m" ? 1e6 : suffix === "%" ? 0.01 : 1);
  if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER)
    throw new PqlError("Numeric value out of range");
  return n;
}
function validate(p: FilterPill) {
  const { field, op, kind, values } = p;
  if (kind === "text") return;
  if (!Object.hasOwn(FIELD_REGISTRY, field) && !dynamic.test(field))
    throw new PqlError("Unknown field " + field);
  if (kind === "exists") return;
  if (["~", "!~"].includes(op)) {
    if (!field.startsWith("attr.") || p.value.length > 256 || /\\[1-9]|\(\?[!=<]|\\k</.test(p.value))
      throw new PqlError("Unsafe regex");
    try {
      new RegExp(p.value);
    } catch {
      throw new PqlError("Invalid regex");
    }
    return;
  }
  if ((kind === "range" || !["=", "!="].includes(op)) && !isNumeric(field) && field !== "severity")
    throw new PqlError("Unsupported comparison for " + field);
  for (const value of values) {
    if (!value || value.length > 1024) throw new PqlError("Invalid value");
    if (enums[field] && !enums[field].includes(value)) throw new PqlError("Invalid " + field + " value");
    if (
      field === "sentiment" &&
      ["negative", "neutral", "positive"].includes(value) &&
      ["=", "!="].includes(op)
    )
      continue;
    if (isNumeric(field)) numeric(field, value);
    if (field === "eval_pass" && !["true", "false", "1", "0"].includes(value))
      throw new PqlError("Expected boolean");
    if (["issue", "surface_id", "id"].includes(field) && !uuid.test(value))
      throw new PqlError("Expected UUID");
  }
}
export function parsePql(input: string): Ast {
  const tokens = tokenize(input);
  let at = 0,
    clauses = 0,
    regex = 0;
  const peek = () => tokens[at];
  const fail = (msg: string): never => {
    throw new PqlError(msg, peek()?.offset ?? input.length);
  };
  const take = (op: string) => {
    if (peek()?.kind === "op" && peek()?.value === op) {
      at++;
      return true;
    }
    return false;
  };
  const requireOp = (op: string) => {
    if (!take(op)) fail("Expected " + op);
  };
  const scalar = (allowRegex = false) => {
    const negative = take("-");
    const token = tokens[at++];
    if (!token || token.kind === "op" || (token.kind === "regex" && !allowRegex))
      return fail("Expected value");
    if (negative && !/^\d/.test(token.value)) return fail("Quote negative string values");
    return (negative ? "-" : "") + token.value;
  };
  function unary(depth: number): Ast {
    if (depth > 16) return fail("Maximum nesting depth is 16");
    if (take("NOT") || take("-")) return { kind: "not", child: unary(depth + 1) };
    if (take("(")) {
      const child = or(depth + 1);
      requireOp(")");
      return child;
    }
    if (++clauses > 64) return fail("Maximum number of clauses is 64");
    const start = peek()?.offset ?? 0;
    const first = scalar();
    let kind: FilterPill["kind"] = "text",
      op = "=",
      field = "",
      values = [first];
    const colon = take(":");
    if (colon || (["!=", ">=", "<=", ">", "<", "="].includes(peek()?.value ?? "") && peek()?.kind === "op")) {
      field = first;
      if (first === "has" || first === "missing") {
        kind = "exists";
        op = first;
        field = scalar();
        values = [];
      } else if (take("(")) {
        kind = "set";
        values = [scalar()];
        while (take("|") || take("OR")) values.push(scalar());
        requireOp(")");
      } else if (take("[")) {
        kind = "set";
        values = [scalar()];
        if (take("..")) {
          kind = "range";
          values.push(scalar());
        } else while (take(",")) values.push(scalar());
        requireOp("]");
      } else {
        kind = "field";
        for (const token of ["!=", ">=", "<=", ">", "<", "=", "~", "!~"])
          if (take(token)) {
            op = token;
            break;
          }
        if (op.includes("~") && ++regex > 3) return fail("Maximum three regex predicates");
        values = [scalar(op.includes("~"))];
      }
      if (values.length > 100) return fail("Too many set values");
      if (Object.hasOwn(aliases, field)) field = aliases[field]!;
    }
    const pill: FilterPill = {
      kind,
      field,
      op,
      values,
      value: values[0] ?? "",
      negated: false,
      id: String(start),
      rawPql: input.slice(start, peek()?.offset).trim(),
      pinned: false,
      disabled: false,
    };
    validate(pill);
    return { kind: "leaf", pill };
  }
  function and(depth: number): Ast {
    const children = [unary(depth)];
    while (peek() && !(peek()?.kind === "op" && ["OR", ")"].includes(peek()?.value ?? ""))) {
      take("AND");
      children.push(unary(depth));
    }
    return children.length === 1 ? children[0]! : { kind: "and", children };
  }
  function or(depth: number): Ast {
    const children = [and(depth)];
    while (take("OR")) children.push(and(depth));
    return children.length === 1 ? children[0]! : { kind: "or", children };
  }
  if (!tokens.length) return { kind: "and", children: [] };
  const ast = or(0);
  if (peek()) fail("Unexpected token");
  return ast;
}
const quote = (v: string) =>
  /^[\w.*%_-]+$/.test(v) && !/^(-\D|AND$|NOT$|OR$)/.test(v) ? v : JSON.stringify(v);
export function pillsToPql(pills: FilterPill[]) {
  return pills
    .filter((p) => !p.disabled)
    .map((p) => {
      const f = p.field + ":",
        value = quote(p.value);
      const body =
        p.kind === "text"
          ? JSON.stringify(p.value)
          : p.kind === "exists"
            ? p.op + ":" + p.field
            : p.kind === "set"
              ? f + "[" + p.values.map(quote).join(",") + "]"
              : p.kind === "range"
                ? f + "[" + p.values.map(quote).join("..") + "]"
                : p.kind === "expr"
                  ? p.rawPql
                  : f + (p.op === "=" ? "" : p.op) + value;
      return (p.negated ? "-" : "") + body;
    })
    .join(" ");
}
function serialize(ast: Ast): string {
  if (ast.kind === "leaf") return pillsToPql([ast.pill]);
  if (ast.kind === "not") return "-" + serialize(ast.child);
  return "(" + ast.children.map(serialize).join(ast.kind === "and" ? " " : " OR ") + ")";
}
export function astToPills(ast: Ast): FilterPill[] {
  if (ast.kind === "and") return ast.children.flatMap(astToPills);
  if (ast.kind === "leaf") return [ast.pill];
  if (ast.kind === "not" && ast.child.kind === "leaf")
    return [{ ...ast.child.pill, negated: true, rawPql: serialize(ast) }];
  return [
    {
      kind: "expr",
      field: "",
      op: "",
      value: "",
      id: serialize(ast),
      values: [],
      rawPql: serialize(ast),
      negated: false,
      pinned: false,
      disabled: false,
    },
  ];
}
export type ClickHouseTargetTable = "product_signals" | "ai_eval_traces";
const traceFields = new Set([
  "surface",
  "surface_id",
  "arr",
  "segment",
  "account",
  "user",
  "release",
  "issue",
  "ai_cost",
  "latency_ms",
  "eval_pass",
  "model",
  "trace",
  "session",
]);
export function compilePql(
  query: string,
  workspaceId: string,
  surfaces?: ReadonlyMap<string, string>,
  target: ClickHouseTargetTable = "product_signals",
) {
  const traces = target === "ai_eval_traces";
  const ast = parsePql(query);
  const params: Record<string, unknown> = { pws: workspaceId };
  let i = 0;
  function bind(value: unknown, type = "String") {
    const key = "p" + i++;
    params[key] = value;
    return "{" + key + ":" + type + "}";
  }
  function leaf(p: FilterPill): string {
    const { field, op, kind, value } = p;
    if (kind === "text") {
      const text = bind(value);
      if (traces)
        return (
          "positionCaseInsensitiveUTF8(concat(feature_key,' ',model_id,' ',failure_mode,' ',trace_id)," +
          text +
          ")>0"
        );
      return (
        "(positionCaseInsensitiveUTF8(title," +
        text +
        ")>0 OR positionCaseInsensitiveUTF8(body," +
        text +
        ")>0)"
      );
    }
    const map = dynamic.exec(field);
    if (traces && !traceFields.has(field) && map?.[1] !== "attr")
      throw new PqlError("FIELD_NOT_AVAILABLE_ON_TARGET_TABLE: " + field);
    const mapName = map?.[1] === "attr" ? "attributes" : "numeric_attributes";
    const key = map ? bind(map[2]) : "";
    const col =
      traces && field === "latency_ms"
        ? "total_latency_ms"
        : traces && field === "model"
          ? "model_id"
          : map
            ? mapName + "[" + key + "]"
            : FIELD_REGISTRY[field]!;
    if (kind === "exists") {
      const sql = map
        ? "mapContains(" + mapName + "," + key + ")"
        : ["issue", "eval_pass"].includes(field)
          ? "isNotNull(" + col + ")"
          : isNumeric(field)
            ? col + "!=0"
            : "notEmpty(toString(" + col + "))";
      return (
        (op === "missing" ? "NOT " : "") +
        "(" +
        (field === "competitor" ? "notEmpty(competitor_mentions)" : sql) +
        ")"
      );
    }
    if (kind === "set")
      return "(" + p.values.map((v) => leaf({ ...p, kind: "field", value: v })).join(" OR ") + ")";
    if (kind === "range")
      return (
        "(" +
        leaf({ ...p, kind: "field", op: ">=", value }) +
        " AND " +
        leaf({ ...p, kind: "field", op: "<=", value: p.values[1]! }) +
        ")"
      );
    const inverse = op === "!=" || op === "!~";
    const negate = (s: string) => (inverse ? "NOT (" + s + ")" : s);
    if (op.includes("~")) return negate("match(" + col + "," + bind(value) + ")");
    if (field === "competitor") return negate("has(competitor_mentions," + bind(value) + ")");
    if (field === "sentiment") {
      if (value === "positive") return negate("sentiment_score > 0.25");
      if (value === "negative") return negate("sentiment_score < -0.25");
      if (value === "neutral") return negate("sentiment_score BETWEEN -0.25 AND 0.25");
    }
    if (field === "severity")
      return (
        "indexOf(['info','low','medium','high','critical'],severity) " +
        op +
        " " +
        bind(severity.indexOf(value) + 1, "UInt8")
      );
    if (isNumeric(field)) {
      const n = numeric(field, value);
      return (
        col +
        " " +
        op +
        " " +
        (field === "arr"
          ? bind(n.toFixed(2), "Decimal64(2)")
          : field === "ai_cost"
            ? bind(n.toFixed(6), "Decimal64(6)")
            : bind(n, "Float64"))
      );
    }
    if (field === "eval_pass")
      return col + " " + op + " " + bind(Number(["true", "1"].includes(value)), "UInt8");
    if (field === "surface" && surfaces?.has(value))
      return "surface_id " + op + " " + bind(surfaces.get(value), "UUID");
    if (["issue", "id", "surface_id"].includes(field)) return col + " " + op + " " + bind(value, "UUID");
    if (value.includes("*"))
      return negate(col + " LIKE " + bind(value.replace(/[\\%_]/g, "\\$&").replaceAll("*", "%")));
    return (field === "type" && !FACETS.includes(value) ? "signal_type" : col) + " " + op + " " + bind(value);
  }
  function emit(node: Ast): string {
    if (node.kind === "leaf") return leaf(node.pill);
    if (node.kind === "not") return "NOT (" + emit(node.child) + ")";
    return node.children.length
      ? "(" + node.children.map(emit).join(node.kind === "and" ? " AND " : " OR ") + ")"
      : "1";
  }
  return {
    where: "workspace_id = {pws:UUID} AND " + (traces ? "" : "is_deleted = 0 AND ") + "(" + emit(ast) + ")",
    params,
  };
}
export function heuristicPql(prompt: string, surfaces: string[], competitors: string[]) {
  const text = prompt.toLowerCase();
  const filters: string[] = [];
  for (const [field, values] of [
    ["surface", surfaces],
    ["competitor", competitors],
    ["segment", ["enterprise", "mid_market", "smb", "trial"]],
    ["type", FACETS],
  ] as const) {
    const value = values.filter((v) => new RegExp("\\b" + v.replaceAll("-", "[- ]") + "\\b").test(text));
    if (value.length) filters.push(field + ":(" + value.map(quote).join("|") + ")");
  }
  const money = text.match(/(?:above|over|below|under|>|<|at least)\s*\$?\s*(\d+(?:\.\d+)?[km]?)\b/);
  if (money) filters.push("arr:" + (/under|below|</.test(money[0]) ? "<" : ">=") + money[1]);
  if (/not resolved|unresolved|open issues/.test(text)) filters.push("-status:resolved");
  if (/\beval(?:uation)? (fail|regression)/.test(text)) filters.push("type:eval_fail");
  if (/\bmargin\b/.test(text)) filters.push("type:margin_spike");
  for (const quote of prompt.matchAll(/"([^"]{1,256})"/g)) filters.push(JSON.stringify(quote[1]));
  return filters.length ? filters.join(" ") : JSON.stringify(prompt.trim());
}
