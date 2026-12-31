import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const css = (name: string) =>
  readFileSync(new URL("./styles/" + name + ".css", import.meta.url), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
const tokens = css("tokens");
function declarations(source: string) {
  return [...source.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map(
    ([, key, value]) => [key!, value!.trim()] as const,
  );
}

it("exports 451 distinct properties across the token and utility layers", () => {
  const names = new Set(declarations(tokens + css("theme") + css("reduced-motion")).map(([k]) => k));
  expect(names.size).toBe(451);
});
const pairs: [string, string, number][] = [
  ["text-primary", "bg-surface", 4.5],
  ["text-primary", "bg-canvas", 4.5],
  ["text-primary", "bg-selected", 4.5],
  ...["text-secondary", "text-tertiary", "border-strong"].flatMap((k) =>
    ["bg-surface", "bg-subtle"].map(
      (bg) => [k, bg, k.startsWith("border") ? 3 : 4.5] as [string, string, number],
    ),
  ),
  ["border-focus", "bg-surface", 3],
  ["text-on-accent", "accent-solid", 4.5],
  ["text-on-accent", "accent-solid-hover", 4.5],
  ["accent-text", "accent-subtle", 4.5],
  ["accent-graphic", "bg-surface", 3],
  ...["critical", "regression", "opportunity", "competitor-threat", "verified-win", "neutral"].map(
    (k) => ["status-" + k + "-text", "status-" + k + "-bg", 4.5] as [string, string, number],
  ),
  ["text-on-accent", "status-critical-solid", 4.5],
  ["text-on-accent", "status-regression-solid", 4.5],
  ...["connected", "connecting", "degraded", "disconnected", "error"].map(
    (k) => ["agent-status-" + k, "bg-subtle", 3] as [string, string, number],
  ),
  ["gtm-product-fill", "gtm-split-track-bg", 3],
  ["gtm-distribution-fill", "gtm-split-track-bg", 3],
  ["pivot-signal-text", "pivot-signal-bg", 4.5],
  ["pivot-signal-icon", "bg-subtle", 3],
  ["text-on-accent", "pivot-signal-solid", 4.5],
  ["horizon-p50-fill", "horizon-track-bg", 3],
  ["horizon-drift-marker", "horizon-track-bg", 3],
];
const block = (selector: string) => tokens.split(selector)[1]!.split("}")[0]!;
for (const theme of ["light", "dark"]) {
  const palette = new Map(
    declarations(block(":root {") + (theme === "dark" ? block('[data-theme="dark"] {') : "")),
  );
  function luminance(name: string) {
    const seen = new Set<string>();
    let value = palette.get(name);
    while (value?.startsWith("var(")) {
      if (seen.has(value)) throw Error("Alias cycle for " + name);
      seen.add(value);
      value = palette.get(value.slice(6, -1));
    }
    if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw Error("Missing token " + name);
    return [0.2126, 0.7152, 0.0722].reduce((acc, weight, i) => {
      const x = parseInt(value.slice(2 * i + 1, 2 * i + 3), 16) / 255;
      return acc + weight * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    }, 0);
  }
  describe(theme + " contrast", () => {
    it.each(pairs)("%s on %s meets %f to 1", (fg, bg, min) => {
      const a = luminance(fg),
        b = luminance(bg);
      expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(min);
    });
  });
}
