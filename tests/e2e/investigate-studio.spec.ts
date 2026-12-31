import { expect, test } from "@playwright/test";
import type { Explore } from "../../apps/web/src/core/models";

const issue = "01950000-0000-7000-8000-000000000101";

test("Switching to shares preserves the volume and normalizes only visible series", async ({ page }) => {
  const report = page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/signals/explore");
  await page.goto("/signals?from=now-7d&mode=raw_signals&stack=severity");
  const { histogram } = (await (await report).json()) as Explore;
  const total = page.locator(".volume-label b");
  const toggle = page.getByRole("button", { name: "Mix, show share of signals per interval" });
  await expect(page.locator(".prior-line")).toBeVisible();
  const volume = await total.textContent();
  await toggle.click();
  await expect(total).toHaveText(volume!);
  await expect(page.locator(".signal-scale")).toContainText("100%");
  await expect(page.locator(".prior-line")).toHaveCount(0);
  const first = page.locator(".chart-key button").first();
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "false");
  const hidden = new URL(page.url()).searchParams.get("hiddenSeries");
  const groups = await page
    .locator(".bin")
    .evaluateAll((bins) =>
      bins.map((bin) =>
        [...bin.querySelectorAll("span")].map(
          (span) => [span.dataset.series!, parseFloat(span.style.height)] as const,
        ),
      ),
    );
  expect(groups).toHaveLength(histogram.length);
  for (const [index, group] of groups.entries()) {
    const bucket = histogram[index]!;
    const visible = bucket.count - (bucket.groups[hidden!] ?? 0);
    expect(group.reduce((n, [, share]) => n + share, 0)).toBeCloseTo(visible ? 100 : 0, 2);
    for (const [key, share] of group) expect(share).toBeCloseTo((100 * bucket.groups[key]!) / visible, 2);
  }
  await toggle.click();
  await expect(page.locator(".prior-line")).toBeVisible();
  await page.getByRole("grid", { name: "Raw signals" }).press("ArrowDown");
  await expect(page.locator(".row-probe-label")).toBeVisible();
  await page.locator(".bars").press("End");
  await expect(page.locator(".row-probe-label")).toBeHidden();
});

test("The response-time shortcuts jump to measured answers in review order", async ({ page }) => {
  const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/evals/traces");
  await page.goto("/signals?mode=ai_traces&from=now-7d");
  const { rows } = (await (await response).json()) as {
    rows: { total_latency_ms: number; trace_id: string }[];
  };
  const timings = rows.map((row) => Number(row.total_latency_ms));
  const measured = timings.filter((ms) => ms > 0).sort((a, b) => a - b);
  const timing = measured[Math.ceil(0.95 * measured.length) - 1]!;
  const at = timings.indexOf(timing);
  await page.getByRole("button", { name: /^P95 / }).click();
  const slider = page.getByRole("slider", { name: "Inspect answer response times" });
  await expect(slider).toHaveValue(String(at));
  await slider.press("Enter");
  await expect.poll(() => new URL(page.url()).searchParams.get("drawer")).toBe("trace:" + rows[at]!.trace_id);
});

test("The issue drawing opens account and source filters in the evidence drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/signals?drawer=issue:" + issue + "&tab=waterfall&theme=dark");
  const chart = page.getByRole("figure", { name: "Customer quotes by source and account" });
  await expect(chart.locator("svg")).toHaveCSS("animation-name", "none");
  await chart.getByRole("button", { name: /^Globex [\d,]+ quotes?/ }).press("Enter");
  await expect(page.locator(".quote-reader").getByRole("button", { name: /^Globex,/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const source = chart.getByRole("button", { name: /^Show quotes from/ }).first();
  const label = await source.innerText();
  await source.click();
  await expect(page.getByRole("searchbox", { name: "Search quotes" })).toHaveValue(label);
  await expect(page.locator(".quote-reader").getByRole("button", { name: "All accounts" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".quote-reader blockquote").first()).toBeVisible();
});

test("Previewing a later playbook step never completes the current one", async ({ page }) => {
  await page.goto("/issues/" + issue + "?tab=playbook");
  const steps = page.getByRole("group", { name: "Preview playbook steps" });
  const focus = page.locator(".playbook-focus");
  await expect(steps).toBeVisible();
  const title = await focus.locator("strong").innerText();
  const progress = await page.locator(".playbook-progress").innerText();
  await steps.getByRole("button").first().press("End");
  await expect(focus.locator("strong")).not.toHaveText(title);
  await expect(focus.getByRole("button", { name: "Mark step complete" })).toHaveCount(0);
  await focus.getByRole("button", { name: "Back to next step" }).click();
  await expect(focus.locator("strong")).toHaveText(title);
  await expect(page.locator(".playbook-progress")).toHaveText(progress, { useInnerText: true });
});
