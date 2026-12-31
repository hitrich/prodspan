export type Observations = Array<number | null>;

// Observation indices, like Array.slice, include start and exclude end. The
// inspector always addresses the original data, even when the plot is zoomed.
export type TrendWindow = { start: number; end: number };

export function peakInterval(values: Observations) {
  let best = -Infinity;
  let low = Infinity;
  let index = -1;
  values.forEach((value, i) => {
    if (value == null || !Number.isFinite(value)) return;
    low = Math.min(low, value);
    if (value > best) {
      best = value;
      index = i;
    }
  });
  return best > low ? index : null;
}

export function shiftWindow(length: number, width: number, start: number): TrendWindow {
  const first = Math.max(0, Math.min(length - width, start));
  return { start: first, end: first + width };
}

export function windowTime(time: TrendTime, { start, end }: TrendWindow): TrendTime {
  return {
    step: time.step,
    from: time.from + start * time.step,
    to: Math.min(time.to, time.from + end * time.step),
  };
}

// Use the same geometry in the plot, its thumbnail and the range control.
// A harmonic mean keeps each segment monotone. The curve passes through
// every sample, goes flat at peaks and never spans a missing observation.
export function traceShape(
  values: Observations,
  y: (value: number) => number,
  width: number,
  bottom: number,
  inset = 0,
) {
  const step = width / values.length;
  const points = values.map((v, i) =>
    v != null && Number.isFinite(v) ? { x: inset + (i + 0.5) * step, y: y(v) } : null,
  );
  function slope(i: number) {
    const at = points[i]!;
    const left = points[i - 1];
    const right = points[i + 1];
    if (!left) return right ? right.y - at.y : 0;
    if (!right) return at.y - left.y;
    const a = at.y - left.y;
    const b = right.y - at.y;
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  }
  let path = "";
  let area = "";
  let run = "";
  let start = 0;
  points.forEach((point, i) => {
    if (!point) return;
    const { x, y } = point;
    const last = points[i - 1];
    if (!last) {
      start = x;
      run = `M${x},${y}`;
    } else {
      const a = `${last.x + step / 3},${last.y + slope(i - 1) / 3}`;
      const b = `${x - step / 3},${y - slope(i) / 3}`;
      run += `C${a} ${b} ${x},${y}`;
    }
    if (points[i + 1]) return;
    // Round line caps give isolated samples a visible footprint.
    path += last ? run : run + "h0";
    if (last) area += `${run}V${bottom}H${start}Z`;
  });
  return { path, area, points };
}

export function ticksFor(values: Observations, unit: "count" | "percent" | "usd") {
  const points = values.filter((value): value is number => value != null && Number.isFinite(value));
  if (!points.length) return [0];
  const top = Math.max(...points);
  const bottom = Math.min(...points);
  if (top === bottom && top === 0) return [0];
  // Counts and money always rise from zero. Give rates enough headroom
  // to see changes, including a negative margin or a constant rate.
  const floor = unit === "percent" ? Math.min(bottom, Math.max(0, top - 3)) : Math.min(0, bottom);
  const minimum = top === floor ? floor - 3 : floor;
  const span = Math.max(0.04, top - minimum);
  const magnitude = 10 ** Math.floor(Math.log10(span / 4));
  const scale =
    [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
      .map((n) => n * magnitude)
      .find((n) => n >= span / 4 && (unit !== "count" || Number.isInteger(n))) ?? 1;
  const first = Math.floor(minimum / scale) * scale;
  const last = (Math.floor(top / scale) + 1) * scale;
  if (unit === "percent" && top <= 100 && last > 100) {
    // A perfect result is the ceiling. Anchor here and step down evenly.
    const n = Math.ceil((100 - minimum) / scale);
    return Array.from({ length: n + 1 }, (_, i) => +(100 - (n - i) * scale).toFixed(4));
  }
  const n = Math.round((last - first) / scale);
  return Array.from({ length: n + 1 }, (_, i) => +(first + i * scale).toFixed(4));
}

export type TrendTime = { from: number; to: number; step: number };

export function labelsFor({ from, to, step }: TrendTime, utc: boolean, count: number, zoomed = false) {
  const hour = 3600000;
  const span = to - from;
  const timeZone = utc ? "UTC" : undefined;
  const day = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: span >= 365 * 24 * hour ? "2-digit" : undefined,
    timeZone,
  });
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: step < 60000 ? "2-digit" : undefined,
    hourCycle: "h23",
    timeZone,
  });
  const start = (i: number) => from + i * step;
  const readings = Array.from({ length: count }, (_, i) => {
    const left = start(i);
    const right = Math.min(to, start(i + 1));
    const firstDay = day.format(left);
    const lastDay = day.format(right);
    return (
      firstDay +
      ", " +
      clock.format(left) +
      " – " +
      (lastDay !== firstDay ? lastDay + ", " : "") +
      clock.format(right)
    );
  });
  const dates = Array.from({ length: count }, (_, i) => day.format(start(i)));
  // Rounding a seven-day interval to a subset of daily labels bunches the
  // last tick. Calculate each axis at the exact divisions it displays.
  const days = span / (24 * hour);
  const axis = (steps: number, precise = false) =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const ratio = i / steps;
      const t = from + span * ratio;
      return {
        ratio,
        label: precise
          ? day.format(t) + " " + clock.format(t)
          : days >= 3 || (days >= 1 && (i === 0 || i === steps))
            ? day.format(t)
            : clock.format(t),
      };
    });
  const full = days >= 3 && days <= 8 ? Math.round(days) : 6;
  return {
    readings,
    dates,
    boundary: (at: "start" | "end") => {
      const instant = at === "start" ? from : to;
      return day.format(instant) + " " + clock.format(instant);
    },
    axes:
      zoomed && days >= 1 && days < 3
        ? { full: axis(3, true), medium: axis(2, true), narrow: axis(1, true), mini: axis(1) }
        : { full: axis(full), medium: axis(3), narrow: axis(2), mini: axis(1) },
  };
}
