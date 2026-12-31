import { randomUUID } from "node:crypto";
import { desktopExecute } from "./desktop-analytics.ts";

export type ClickHouseRole = "admin" | "reader" | "writer" | "eval" | "eraser";
export type QueryParams = Record<string, unknown>;

function credentials(role: ClickHouseRole) {
  switch (role) {
    case "admin":
      return ["prodspan_admin", process.env.CLICKHOUSE_ADMIN_PASSWORD] as const;
    case "eval":
      return ["prodspan_eval", process.env.CLICKHOUSE_EVAL_PASSWORD] as const;
    case "writer":
      return ["prodspan_ingest_rw", process.env.CLICKHOUSE_INGEST_PASSWORD] as const;
    case "eraser":
      return ["prodspan_eraser", process.env.CLICKHOUSE_ERASE_PASSWORD] as const;
    case "reader":
      return [process.env.CLICKHOUSE_USER || "prodspan_query_ro", process.env.CLICKHOUSE_PASSWORD] as const;
  }
}

// The HTTP query parameter wire format is escaped TSV. Values remain bound
// separately from SQL, including array literals and strings containing tabs.
function parameter(value: unknown): string {
  if (value === null) return "\\N";
  if (value instanceof Date) return value.toISOString().slice(0, 23).replace("T", " ");
  if (Array.isArray(value)) {
    return (
      "[" +
      value
        .map((item) => {
          if (item === null) return "NULL";
          if (typeof item === "string") return "'" + parameter(item).replaceAll("'", "\\'") + "'";
          return parameter(item);
        })
        .join(",") +
      "]"
    );
  }
  if (typeof value === "string")
    return value
      .replaceAll("\\", "\\\\")
      .replaceAll("\t", "\\t")
      .replaceAll("\n", "\\n")
      .replaceAll("\r", "\\r");
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "bigint") return value.toString();
  throw new TypeError("Unsupported ClickHouse query parameter");
}

export async function execute(
  role: ClickHouseRole,
  sql: string,
  params: QueryParams = {},
  signal?: AbortSignal,
  database = "prodspan",
  payload?: string,
): Promise<string> {
  if (process.env.PRODSPAN_DESKTOP === "true") {
    signal?.throwIfAborted();
    return desktopExecute(role, sql, params, payload);
  }
  const [user, password] = credentials(role);
  if (!password || !process.env.CLICKHOUSE_URL) {
    throw new Error(`Missing ClickHouse connection settings for ${role}`);
  }
  const url = new URL(process.env.CLICKHOUSE_URL);
  url.searchParams.set("database", database);
  url.searchParams.set("query_id", randomUUID());
  url.searchParams.set("wait_end_of_query", "1");
  if (payload !== undefined) url.searchParams.set("query", sql);
  for (const [key, value] of Object.entries(params)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) throw new Error("Invalid parameter name");
    url.searchParams.set("param_" + key, parameter(value));
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-ClickHouse-User": user, "X-ClickHouse-Key": password },
    body: payload ?? sql,
    redirect: "error",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(role === "reader" ? 30000 : 120000),
  });
  const body = await response.text();
  if (!response.ok || response.headers.has("X-ClickHouse-Exception-Code")) {
    const code = response.headers.get("X-ClickHouse-Exception-Code") ?? response.status;
    // Keep raw queries, provider credentials and record fragments out of logs.
    const diagnostic = process.env.PRODSPAN_DB_DEBUG === "true" ? ": " + body.slice(0, 700) : "";
    throw new Error(`ClickHouse ${role} error ${code}${diagnostic}`);
  }
  return body.trim();
}

export async function chQuery<T = Record<string, unknown>>(
  sql: string,
  params: QueryParams = {},
  signal?: AbortSignal,
): Promise<T[]> {
  const statement = sql.trim().replace(/;$/u, "");
  const result = await execute("reader", statement + "\nFORMAT JSONEachRow", params, signal);
  if (!result) return [];
  return result.split("\n").map((row) => JSON.parse(row) as T);
}
