// Local frequency caps are scoped to a workspace and user, including across
// tabs. Only a fixed topic name and the time an offer appeared are remembered.
const minute = 60_000;
const day = 1440 * minute;
const week = 7 * day;
export const dwellMs = 9_000;
export const settleMs = 3_000;

type Exposure = { topic: string; at: number };
export type Preferences = { muted: boolean; quietUntil: number; seen: Exposure[] };

export function preferences(raw: string | null, now: number): Preferences {
  const defaults: Preferences = { muted: false, quietUntil: 0, seen: [] };
  if (!raw) return defaults;
  try {
    const data = JSON.parse(raw);
    if (typeof data?.muted === "boolean") defaults.muted = data.muted;
    if (Number.isFinite(data?.quietUntil) && data.quietUntil > now) defaults.quietUntil = data.quietUntil;
    if (Array.isArray(data?.seen)) {
      for (const entry of data.seen) {
        if (typeof entry?.topic === "string" && Number.isFinite(entry.at) && entry.at > now - week)
          defaults.seen.push({ topic: entry.topic, at: entry.at });
      }
    }
  } catch {
    // Invalid storage should never interfere with the workspace.
  }
  return defaults;
}

export function maySuggest(policy: Preferences, topic: string, now: number) {
  if (policy.muted || policy.quietUntil > now) return false;
  if (policy.seen.some(({ at, topic: id }) => now - at < (id === topic ? week : 30 * minute))) return false;
  return policy.seen.filter(({ at }) => now - at < day).length < 2;
}

export function offered(policy: Preferences, topic: string, at: number): Preferences {
  return { ...policy, seen: [...policy.seen.filter((e) => e.at > at - week), { topic, at }] };
}

export function dismissForDay(policy: Preferences, now: number): Preferences {
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  return { ...policy, quietUntil: tomorrow.getTime() };
}
