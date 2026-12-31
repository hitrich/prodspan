import { expect, it } from "vitest";
import { labelsFor, peakInterval, shiftWindow, ticksFor, traceShape, windowTime } from "./trend-scale";

it("places counts on an integer scale with headroom and no padded empty ranges", () => {
  expect(ticksFor([null, null], "percent")).toEqual([0]);
  expect(ticksFor([0, 0], "count")).toEqual([0]);
  expect(ticksFor([0, 1], "count")).toEqual([0, 1, 2]);
  expect(ticksFor([435, 692, null], "count")).toEqual([0, 200, 400, 600, 800]);
  expect(ticksFor([310000, 359823.5], "usd")).toEqual([0, 100000, 200000, 300000, 400000]);
});

it("preserves signed margins and stops an evaluation axis at a perfect score", () => {
  for (const data of [[-36, -25], [-81, 55], [-8], [0.5], [59.8, 71.8], [74, 100], [100]]) {
    const ticks = ticksFor(data, "percent");
    expect(ticks[0]).toBeLessThanOrEqual(Math.min(...data));
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(Math.max(...data));
    expect(ticks.at(-1)).toBeLessThanOrEqual(100);
    for (let i = 2; i < ticks.length; ++i) {
      expect(ticks[i]! - ticks[i - 1]!).toBeCloseTo(ticks[1]! - ticks[0]!);
    }
  }
});

it("labels intervals across midnight and caps the last sample at the actual upper bound", () => {
  const from = Date.UTC(2026, 11, 30, 23, 58);
  const to = from + 5 * 60000;
  const { readings, dates } = labelsFor({ from, to, step: 3 * 60000 }, true, 2);
  expect(readings).toEqual(["Dec 30, 23:58 – Dec 31, 00:01", "Dec 31, 00:01 – 00:03"]);
  expect(dates).toEqual(["Dec 30", "Dec 31"]);
});

it("keeps date ticks evenly spaced on a seven-day chart at every width", () => {
  const from = Date.UTC(2026, 11, 23, 0, 0);
  const span = 7 * 86400000;
  const { axes } = labelsFor({ from, to: from + span, step: span / 30 }, true, 30);
  expect(axes.full).toHaveLength(8);
  expect(axes.medium).toHaveLength(4);
  expect(axes.narrow).toHaveLength(3);
  expect(axes.mini).toHaveLength(2);
  for (const ticks of Object.values(axes)) {
    expect(ticks[0]).toEqual({ label: "Dec 23", ratio: 0 });
    expect(ticks.at(-1)).toEqual({ label: "Dec 30", ratio: 1 });
    for (let i = 1; i < ticks.length; i++) {
      expect(ticks[i]!.ratio - ticks[i - 1]!.ratio).toBeCloseTo(1 / (ticks.length - 1));
    }
  }
});

it("finds the first measured peak without implying movement in a flat or empty series", () => {
  expect(peakInterval([null, -7, -1, -5, -1, null])).toBe(2);
  expect(peakInterval([1, null, 1])).toBeNull();
  expect(peakInterval([null, null, NaN])).toBeNull();
  expect(peakInterval([null, 5, null])).toBeNull();
});

it("keeps the selected span as it hits either edge and caps the final partial interval", () => {
  expect(shiftWindow(30, 10, -3)).toEqual({ start: 0, end: 10 });
  const final = shiftWindow(30, 10, 25);
  expect(final).toEqual({ start: 20, end: 30 });
  expect(windowTime({ from: 100, to: 398, step: 10 }, final)).toEqual({ from: 300, to: 398, step: 10 });
});

it("keeps gaps out of the shaded area and places the true extrema on horizontal tangents", () => {
  const { path, area, points } = traceShape([2, 8, 3, null, 5], (v) => v, 150, 10);
  expect(points[1]).toEqual({ x: 45, y: 8 });
  expect(points[3]).toBeNull();
  expect(path).toContain("35,8 45,8C55,8");
  expect(path).toContain("M135,5h0");
  expect(area).toMatch(/V10H15Z$/);
  expect(traceShape([], (v) => v, 10, 9)).toEqual({ path: "", area: "", points: [] });
});
