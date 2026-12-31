// Diagnostic for a seeded demo running a production build. No rule is saved.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const baseURL = process.env.BASE_URL || "http://127.0.0.1:3000";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 1440, height: 900 },
    reducedMotion: "no-preference",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const result = { chromium: browser.version() };
  const client = await page.context().newCDPSession(page);
  await client.send("Performance.enable");
  async function cpu() {
    const { metrics } = await client.send("Performance.getMetrics");
    return metrics.find((m) => m.name === "TaskDuration").value * 1000;
  }
  async function open(path) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
  }
  async function measure(selector, move, watch, spot) {
    const el = page.locator(selector).first();
    await el.waitFor();
    const rect = await el.boundingBox();
    const x = spot?.x ?? rect.x + rect.width / 2,
      y = spot?.y ?? rect.y + rect.height / 2;
    const dragging = move === "threshold" || move === "pan";
    if (dragging) {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    await page.evaluate(
      ({ watch, move }) => {
        const target = document.querySelector(watch);

        const stamps = [];
        let updates = 0;
        const value = () => {
          if (move === "threshold") return target.getAttribute("aria-valuenow");
          if (move === "pan") return target.style.transform;
          if (move === "scroll") return target.querySelector(".virtual-row")?.id;
          if (move === "helpers" || move === "welcome") return target.style.getPropertyValue("--look-x");
          return target.textContent;
        };
        let last = value();
        const sample = () => {
          const current = value();
          if (current !== last) updates++;
          last = current;
        };
        window.frameClock = {
          start() {
            const run = (t) => {
              sample();
              stamps.push(t);
              window.timer = requestAnimationFrame(run);
            };
            window.timer = requestAnimationFrame(run);
          },
          end() {
            cancelAnimationFrame(window.timer);
            return { updates, stamps };
          },
        };
      },
      { watch, move },
    );
    const start = await cpu();
    await page.evaluate(() => window.frameClock.start());
    if (dragging) {
      if (move === "threshold") await page.mouse.move(x, y + 72, { steps: 120 });
      else await page.mouse.move(x + 120, y + 48, { steps: 120 });
    } else {
      await el.evaluate(async (node, move) => {
        const rect = node.getBoundingClientRect();
        for (let i = 0; i < 120; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          if (move === "scroll") node.scrollTop = 32 * (i + 1);
          else
            node.dispatchEvent(
              new PointerEvent("pointermove", {
                bubbles: true,
                pointerType: "mouse",
                clientX: rect.x + 5 + ((i % 30) / 29) * (rect.width - 10),
                clientY: rect.y + rect.height / 2,
              }),
            );
        }
      }, move);
    }
    const { stamps, updates } = await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => resolve(window.frameClock.end()))),
    );
    const taskMs = (await cpu()) - start;
    if (dragging) await page.mouse.up();
    const intervals = stamps
      .slice(1)
      .map((s, i) => s - stamps[i])
      .sort((a, b) => a - b);
    const elapsed = stamps.at(-1) - stamps[0];
    const round = (n) => Math.round(n * 100) / 100;
    result[move] = {
      frames: intervals.length,
      updatedFrames: updates,
      meanFps: round((intervals.length * 1000) / elapsed),
      p95FrameMs: round(intervals[Math.ceil(0.95 * intervals.length) - 1]),
      longFrames: intervals.filter((x) => x > 25).length,
      meanMainThreadMsPerUpdate: round(taskMs / updates),
    };
    assert(updates > 60, move + " did not update enough frames: " + JSON.stringify(result));
  }
  await open("/overview?welcome=1");
  await page.getByRole("heading", { name: /Welcome/ }).waitFor();
  await page.waitForTimeout(600);
  await measure(".start-art .portrait", "welcome", ".start-art .portrait-model .helper-body");
  await page.getByRole("button", { name: "Skip guide" }).click();
  await open("/overview");
  await measure(".metric-plot", "scrub", ".metric-tray .metric output");
  assert.equal(await page.locator(".metric-tray .metric output:visible").count(), 5);
  await page.getByRole("button", { name: "AI helpers", exact: true }).click();
  const picker = page.locator(".helper-grid");
  await picker.waitFor();
  await page.waitForTimeout(1600);
  await measure(".helper-grid", "helpers", ".helper-grid [data-figure=pico] .helper-body");
  await page.keyboard.press("Escape");
  await open("/signals?mode=raw_signals&from=now-90d&to=now");
  const grid = page.getByRole("grid", { name: "Raw signals" });
  await grid.waitFor();
  result.rows = Number(await grid.getAttribute("aria-rowcount")) - 1;
  assert(result.rows > 100000);
  await measure(".virtual-grid", "scroll", ".virtual-grid");
  result.mounted = await grid.locator(".virtual-row").count();
  assert(result.mounted < 80);
  await open("/rules/new");
  const threshold = page.getByRole("slider").first();
  await threshold.waitFor();
  const before = await threshold.getAttribute("aria-valuenow");
  await measure(".ps-threshold [role=slider]", "threshold", ".ps-threshold [role=slider]");
  await page.waitForTimeout(900);
  assert.notEqual(await threshold.getAttribute("aria-valuenow"), before);
  await open("/strategy");
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(500);
  const target = await page.locator(".react-flow__pane").boundingBox();
  const spot = await page.evaluate(({ x, y, height, width }) => {
    for (let j = 0.3; j < 0.8; j += 0.05)
      for (let i = 0.1; i < 0.76; i += 0.05) {
        const point = { x: x + i * width, y: y + j * height };
        if (document.elementFromPoint(point.x, point.y)?.matches(".react-flow__pane")) return point;
      }
    return null;
  }, target);
  assert(spot, "Strategy canvas has no drag area");
  await measure(".react-flow__pane", "pan", ".react-flow__viewport", spot);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
