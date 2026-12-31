import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { RadarFinding } from "@prodspan/idea-gtm/radar";

export function redditEnabled(workspace: string) {
  return Boolean(
    workspace &&
      workspace === process.env.PRODSPAN_REDDIT_WORKSPACE_ID &&
      process.env.PRODSPAN_REDDIT_TOKEN_FILE &&
      process.env.PRODSPAN_REDDIT_USER_AGENT?.trim(),
  );
}

// Read the current short-lived service credential at request time. Neither a
// job payload nor a cache entry can carry credentials to another workspace.
export async function redditHeaders(workspace: string) {
  if (!redditEnabled(workspace)) throw Error("Reddit is unavailable");
  const token = (await readFile(process.env.PRODSPAN_REDDIT_TOKEN_FILE!, "utf8")).trim();
  if (!token || /\s/.test(token)) throw Error("Reddit is unavailable");
  return { authorization: "Bearer " + token, "user-agent": process.env.PRODSPAN_REDDIT_USER_AGENT!.trim() };
}

const listing = z.object({
  kind: z.literal("Listing"),
  data: z.object({ children: z.array(z.unknown()).max(100) }),
});
const post = z.object({
  kind: z.literal("t3"),
  data: z.object({
    id: z.string().regex(/^[a-z0-9]+$/i),
    title: z.string().max(500),
    selftext: z.string().optional(),
    score: z.number().int().min(0),
    created_utc: z.number().positive().max(253402300799),
    subreddit_type: z.literal("public"),
    removed_by_category: z.null().optional(),
    over_18: z.literal(false),
  }),
});

// Keep only public post text, score, date and a canonical thread link. A
// comment count is not a count of unique participants. Ignore it entirely.
export function redditReports(data: unknown): RadarFinding[] {
  const entries = listing.parse(data).data.children;
  const rows: RadarFinding[] = [];
  for (const entry of entries) {
    const parsed = post.safeParse(entry);
    if (!parsed.success) continue;
    const row = parsed.data.data;
    if (/^\[(removed|deleted)\]$/i.test(row.selftext?.trim() ?? "")) continue;
    const excerpt = (row.title + " " + (row.selftext ?? "")).trim().slice(0, 16384);
    if (excerpt.length < 12) continue;
    rows.push({
      sourceKind: "community_pain_thread",
      sourceUrl: "https://www.reddit.com/comments/" + row.id.toLowerCase() + "/",
      text: excerpt,
      engagementCount: row.score,
      observedAt: new Date(row.created_utc * 1000).toISOString(),
    });
  }
  return rows;
}
