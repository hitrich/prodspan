export type Row = Record<string, unknown>;

export function rec(v: unknown): Row {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
}

export function array(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

export function str(v: unknown, blank = ""): string {
  return typeof v === "string" || typeof v === "number" ? String(v) : blank;
}

export function safePath(input: string): boolean {
  return (
    /^\/(?:overview|signals|issues|surfaces|sources|bets|strategy|competitors|rules|briefing|radar|pivot|launch|ai\/inbox|settings\/ai)(?:[/?#]|$)/.test(
      input,
    ) && !/[\\\r\n\t]/.test(input)
  );
}
