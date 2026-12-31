import { mkdir, writeFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const screens = [
  "overview",
  "surfaces",
  "signals",
  "issues/01950000-0000-7000-8000-000000000101",
  "strategy",
  "bets",
  "competitors",
  "rules",
  "briefing",
  "radar",
  "pivot",
  "launch",
  "settings/ai",
  "ai/inbox",
  "sources",
  "settings",
];
const sizes = [
  [1440, 900],
  [1024, 768],
] as const;
const output = process.env.PRODSPAN_VISUAL_OUTPUT;
type MetricWindow = Window & { measurements: { cls: number; events: number[]; shifts: string[] } };
for (const [width, height] of sizes)
  for (const theme of ["light", "dark"])
    for (const route of screens) {
      test(route + " · " + theme + " " + width, async ({ page }, info) => {
        const issues: string[] = [];
        page.on("pageerror", (error) => issues.push(error.message));
        page.on("console", (message) => {
          if (message.type() === "error") issues.push(message.text());
        });
        page.on("response", (r) => {
          if (r.status() >= 400) issues.push(r.status() + " " + r.url());
        });
        await page.setViewportSize({ width, height });
        await page.addInitScript((theme) => {
          localStorage.setItem("prodspan.theme", theme);
          const metrics = ((window as unknown as MetricWindow).measurements = {
            cls: 0,
            events: [] as number[],
            shifts: [] as string[],
          });
          const observer = new PerformanceObserver((list) => {
            for (const value of list.getEntries()) {
              const event = value as PerformanceEntry & {
                hadRecentInput?: boolean;
                value: number;
                interactionId?: number;
                sources?: { node: Element }[];
              };
              if (value.entryType === "layout-shift" && !event.hadRecentInput) {
                metrics.cls += event.value;
                metrics.shifts.push(
                  event.value.toFixed(4) +
                    " " +
                    event.sources?.map((s) => s.node?.nodeName + "." + s.node?.className).join(" "),
                );
              }
              if (value.entryType === "event" && event.interactionId) metrics.events.push(value.duration);
            }
          });
          observer.observe({ type: "layout-shift", buffered: true });
          observer.observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
        }, theme);
        // The rolling 24-hour demo has near-tied categories that swap positions
        // between theme runs. The full seed preserves ranked labels for comparison
        // without hiding the legend or facets. Controls tests cover the default.
        const pathWithRange = route === "signals" ? "/signals?from=now-90d&to=now" : "/" + route;
        const res = await page.goto(pathWithRange);
        expect(res?.status()).toBe(200);
        await expect(page).toHaveTitle(/ProdSpan/);
        await expect(page.locator("main h1").first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(page.locator("nextjs-portal")).toHaveCount(0);
        const errors = await page.locator("main [role=alert]").allTextContents();
        for (const e of errors)
          if (/Request failed|Internal Server Error|Cannot GET|Unexpected|could not load/i.test(e))
            issues.push(e);
        const overflow = await page.evaluate(() => {
          const el = document.querySelector("main")!;
          return el.scrollWidth - el.clientWidth;
        });
        const path = route.split("/").join("-") + "-" + width + "-" + theme;
        const file = info.outputPath(path + ".png");
        if (output) await mkdir(output, { recursive: true });
        const snapshot = await page.screenshot({
          path: output ? output + "/" + path + ".png" : file,
          animations: "disabled",
        });
        await info.attach("screen", { body: snapshot, contentType: "image/png" });
        // Measure the interaction before injecting axe and its accessibility tree into the page.
        // Wait for two frames after the screenshot so its capture doesn't overlap the input.
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        await page.keyboard.press("Control+k");
        await expect(page.getByRole("dialog", { name: "Search or run a command" })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: "Search or run a command" })).toHaveCount(0);
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        const metrics = await page.evaluate(() => (window as unknown as MetricWindow).measurements);
        const { violations } = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        const audit = violations
          .filter((v) => ["serious", "critical"].includes(v.impact || ""))
          .map((v) => ({
            id: v.id,
            nodes: v.nodes.map((n) => [n.target[0], n.failureSummary?.slice(0, 250)]),
          }));
        const report = {
          path,
          audit,
          issues,
          overflow,
          cls: metrics.cls,
          shifts: metrics.shifts,
          inp: Math.max(0, ...metrics.events),
        };
        if (output) await writeFile(output + "/" + path + ".json", JSON.stringify(report));
        console.log(JSON.stringify(report));
        if (route === "overview") {
          // The rolling active-user trace covers the sampled week. Check the actual
          // rendered ink before excluding the moving data layer from the pixel diff.
          const coverage = await page
            .locator(".metric-plot canvas")
            .first()
            .evaluate((canvas: HTMLCanvasElement) => {
              const { width, height } = canvas;
              const rgba = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
              const columns = new Set<number>();
              for (let i = 3; i < rgba.length; i += 4) {
                if (rgba[i]! > 200) columns.add(Math.floor(i / 4) % width);
              }
              return columns.size / width;
            });
          expect.soft(coverage).toBeGreaterThan(0.9);
        }
        if (route === "surfaces") {
          // The rolling volume changes every hour. Check each actual band against
          // its key before comparing the grid, axes, readings and controls.
          const chart = page.locator(".flow-graph > svg");
          await expect(chart).toBeVisible();
          const entries = await page.locator(".flow-key button").evaluateAll((keys) =>
            keys.map((key) => {
              const ring = key.querySelector(".flow-share circle:last-child")!;
              return {
                color: getComputedStyle(ring).stroke,
                visible: ring.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
                count: Number(key.querySelector(".flow-count b")!.textContent?.replaceAll(",", "")),
                share: 1 - Number(ring.getAttribute("stroke-dashoffset")),
              };
            }),
          );
          const colors = entries.map((entry) => entry.color);
          const total = entries.reduce((sum, entry) => sum + entry.count, 0);
          for (const entry of entries) {
            expect.soft(entry.visible).toBe(true);
            expect.soft(entry.share).toBeCloseTo(entry.count / total, 5);
          }
          const bands = await chart.evaluate((svg: SVGSVGElement) =>
            Array.from(svg.querySelectorAll("path"), (band) => {
              const style = getComputedStyle(band);
              const bounds = band.getBBox();
              return {
                color: style.fill,
                visible: band.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
                width: bounds.width / svg.viewBox.baseVal.width,
                height: bounds.height / svg.viewBox.baseVal.height,
              };
            }),
          );
          expect.soft(colors.length).toBeGreaterThan(1);
          expect.soft(new Set(colors).size).toBe(colors.length);
          expect.soft(bands.map((band) => band.color)).toEqual(colors);
          for (const band of bands) {
            expect.soft(band.visible).toBe(true);
            expect.soft(band.width).toBeCloseTo(1);
            expect.soft(band.height).toBeGreaterThan(0);
          }
        }
        if (process.env.PRODSPAN_VISUAL_DIFF === "1") {
          // Relative dates, source events and charts change as the rolling seed moves.
          // Preserve the unmasked original above. Use only stable geometry for pixel comparison.
          const mask = page.locator(
            "main .probe canvas, main .metric-tray .metric-plot canvas, main .histogram, main .ticks, main .waterfall time, main .trigger-graph figure, main .ps-table time",
          );
          await expect.soft(page).toHaveScreenshot(path + ".png", {
            animations: "disabled",
            caret: "hide",
            stylePath: route === "surfaces" ? "tests/e2e/surface-snapshot.css" : undefined,
            mask: [mask],
            maskColor: theme === "dark" ? "#181A22" : "#F4F5F7",
            maxDiffPixelRatio: 0.004,
            threshold: 0.2,
            timeout: 4500,
          });
        }
        expect.soft(issues).toEqual([]);
        expect.soft(overflow).toBeLessThanOrEqual(1);
        expect.soft(audit).toEqual([]);
        expect.soft(report.cls).toBeLessThanOrEqual(0.01);
        expect.soft(report.inp).toBeLessThanOrEqual(200);
      });
    }
