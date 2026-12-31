import { describe, expect, it } from "vitest";
import { dismissForDay, maySuggest, offered, preferences } from "./timing";

const now = new Date(2026, 2, 12, 11, 0, 0).getTime();
const min = 60_000,
  day = 1440 * min;
const defaults = preferences(null, now);

describe("Quiet assistant suggestions", () => {
  it("waits between topics, keeps a rolling daily cap, and leaves a topic alone for a week", () => {
    const one = offered(defaults, "signals-empty-filter", now);
    expect(maySuggest(one, "overview-critical", now + 29 * min)).toBe(false);
    expect(maySuggest(one, "overview-critical", now + 30 * min)).toBe(true);
    const two = offered(one, "overview-critical", now + 30 * min);
    expect(maySuggest(two, "launch-funnel-gap", now + day - 1)).toBe(false);
    expect(maySuggest(two, "launch-funnel-gap", now + day)).toBe(true);
    expect(maySuggest(two, "signals-empty-filter", now + 6 * day)).toBe(false);
    expect(maySuggest(two, "signals-empty-filter", now + 7 * day)).toBe(true);
  });
  it("respects local midnight and keeps muted workspaces muted after restart", () => {
    const paused = dismissForDay(defaults, now);
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    expect(maySuggest(paused, "first", midnight.getTime() - 1)).toBe(false);
    expect(maySuggest(paused, "first", midnight.getTime())).toBe(true);
    expect(
      maySuggest(preferences(JSON.stringify({ ...paused, muted: true }), now + day), "first", now + day),
    ).toBe(false);
  });
  it("removes outdated topics, ignores invalid storage, and does not keep view data", () => {
    expect(preferences("{", now)).toEqual(defaults);
    const recovered = preferences(
      JSON.stringify({
        seen: [
          null,
          { topic: "old", at: now - 7 * day },
          { topic: "new", at: now, message: "private", view: "/signals" },
        ],
      }),
      now,
    );
    expect(recovered.seen).toEqual([{ topic: "new", at: now }]);
  });
});
