import { expect, test } from "@playwright/test";
import { capture, checkPageHealth } from "./wave4-checks";

checkPageHealth();

// Recording a trace captures DOM snapshots and frames while the user interacts.
// Keep failure screenshots and the browser's timing data for this measurement.
test.use({ trace: "off" });

test("Pause before work and steer the worker-parsed expert stream", async ({ page }) => {
  const worker = page.waitForEvent("worker");
  await page.goto("/overview?copilot=open");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("Which checkout issue has the most customer evidence?");
  await page.getByLabel("Review plan").check();
  await editor.press("Enter");
  const plan = page.getByRole("region", { name: "Analysis plan" });
  await expect(plan).toBeVisible();
  await worker;
  await expect(plan).toHaveAttribute("data-paused", "true");
  await page.evaluate(() => document.fonts.ready);
  const sample = await page.evaluateHandle(() => {
    const stats = {
      durationUpperBound: 16,
      cls: 0,
      shifts: [] as string[],
      slow: [] as {
        event: string;
        target?: string;
        duration: number;
        inputDelay: number;
        processing: number;
      }[],
    };
    type Interaction = PerformanceEventTiming & { interactionId?: number };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Interaction[])
        if (e.interactionId) {
          stats.durationUpperBound = Math.max(stats.durationUpperBound, e.duration);
          if (e.duration > 50) {
            stats.slow.push({
              event: e.name,
              target: e.target?.nodeName,
              duration: e.duration,
              inputDelay: Math.round(e.processingStart - e.startTime),
              processing: Math.round(e.processingEnd - e.processingStart),
            });
          }
        }
    }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { hadRecentInput: boolean; value: number })[])
        if (!e.hadRecentInput) {
          stats.cls += e.value;
          const details = e as PerformanceEntry & { sources?: { node?: Element }[] };
          for (const source of details.sources ?? [])
            stats.shifts.push(String(source.node?.nodeName) + "." + source.node?.className);
        }
    }).observe({ type: "layout-shift" });
    return stats;
  });
  // Keep panel entry and optional screenshot encoding out of the next input's frame.
  const afterPaint = () =>
    page.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
  await afterPaint();
  await plan.getByLabel("Allow requested drafts", { exact: false }).uncheck();
  await plan.getByLabel("Steer analysis").fill("Focus on checkout");
  await capture(page, "plan");
  await afterPaint();
  const next = page.waitForResponse((r) => r.url().includes("/checkpoints/") && r.url().endsWith("/resume"));
  await plan.getByRole("button", { name: "Resume" }).click();
  expect((await next).status()).toBe(200);
  await expect(plan).toBeHidden();
  await expect(page.getByRole("region", { name: "Completed analysis" })).toBeVisible();
  await expect(editor).toBeEnabled();
  await afterPaint();
  const timings = await sample.jsonValue();
  console.log("Active review interactions, ms and unexpected layout shifts", timings);
  if (process.env.PRODSPAN_VISUAL_DIFF === "1") {
    expect(timings.durationUpperBound).toBeLessThanOrEqual(50);
    expect(timings.cls).toBe(0);
  }
});
