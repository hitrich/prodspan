import { CUTROOM_WORKSPACE_ID, DEMO_USER_ID } from "../../packages/db/src/index.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { ago, forWorkspace } from "../fixture.ts";

export const workspace = CUTROOM_WORKSPACE_ID;
export const owner = DEMO_USER_ID;
export const insert = forWorkspace(workspace);
export const id = (n: number) => workspace.slice(0, -12) + String(n).padStart(12, "0");
export const seed = 20261230;
export const price = 29;
export const exportWedge =
  "Keep the active speaker in frame, preview the vertical crop and export a captioned clip without opening a timeline.";

export const surfaces = [
  ["first-export", "First export", "onboarding", 53, 98, "Vertical preview and export. " + exportWedge],
  [
    "clip-finder",
    "AI clip finder",
    "ai_feature",
    77,
    82,
    "Select complete answers and preserve the question that makes each answer clear.",
  ],
  [
    "caption-studio",
    "Caption studio",
    "ai_feature",
    84,
    64,
    "Speaker labels, reusable show glossaries and caption timing.",
  ],
  [
    "review-room",
    "Client review",
    "web_flow",
    93,
    36,
    "Send a private clip to a producer for time-coded feedback and approval.",
  ],
  [
    "checkout-billing",
    "Studio upgrade",
    "billing",
    95,
    20,
    "Upgrade to a paid export plan and review monthly render minutes.",
  ],
] as const;

export const releases = [
  ["v1.4.0", "bc64e17", "Switch vertical previews to the new crop renderer", 0, 284, 8],
  ["v1.3.3", "920cb31", "Cache episode transcripts for clip ranking", 1, 267, 16],
  ["v1.3.2", "a4b39d8", "Save guest names in show glossaries", 2, 245, 21],
  ["v1.3.1", "fdb7128", "Allow guest approval by private link", 3, 227, 42],
  ["v1.3.0", "e537bb1", "Preview the Studio plan at export", 4, 202, 50],
] as const;

// One annual subscription per affected seat. Account groups are disjoint.
export const issues = [
  {
    surface: 0,
    title: "First vertical export stalls at 92%",
    kind: "friction_bug",
    severity: "critical",
    seats: 22,
    summary:
      "The v1.4 crop renderer waits for the preview to finish twice on long interviews. The first clip never reaches Downloads.",
    quotes: [
      "I get to 92% on the guest clip and nothing moves. I clicked Export four times.",
      "Our workaround is to render in landscape and crop again on my phone.",
      "I only use this for our weekly show. A 58-minute interview has been stuck at 92% since breakfast.",
      "I can play the preview but I cannot download the vertical version for our sponsor.",
    ],
  },
  {
    surface: 1,
    title: "Clip suggestions cut off the question",
    kind: "ai_quality_regression",
    severity: "high",
    seats: 12,
    summary:
      "The ranking model starts at the answer even when a pronoun needs context. Editors reopen the transcript to restore the host’s question.",
    quotes: [
      "The clip opens with ‘because of that’ and nobody knows what ‘that’ means.",
      "I have to pull the start handle back on every answer we choose.",
    ],
  },
  {
    surface: 3,
    title: "Agencies need a guest approval trail",
    kind: "competitive_gap",
    severity: "high",
    seats: 9,
    summary: "Three shows moved to ReelHarbor after losing track of which edit the client approved.",
    quotes: [
      "ReelHarbor keeps an approval beside each render. I need that record for the sponsor.",
      "I cannot prove which caption revision the client signed off on.",
    ],
  },
  {
    surface: 2,
    title: "Guest names revert after a recut",
    kind: "friction_bug",
    severity: "medium",
    seats: 6,
    summary: "Trimming a clip after correcting a guest name discards glossary overrides.",
    quotes: [
      "I fixed Mira three times and each trim changes it back to Myra.",
      "Our sponsor name changed when I removed six seconds of silence.",
    ],
  },
  {
    surface: 0,
    title: "Speaker crop follows the wrong mic",
    kind: "ux_dropoff",
    severity: "medium",
    seats: 5,
    summary: "In two-person shots a laugh on the host track takes focus away from the guest.",
    quotes: [
      "Our hack is to mute the host before the first crop pass.",
      "I use this only for the rough cut because the camera jumps on every laugh.",
    ],
  },
  {
    surface: 4,
    title: "Render minutes unclear before upgrading",
    kind: "unmet_need",
    severity: "medium",
    seats: 4,
    summary: "Buyers cannot tell whether processing the same episode twice consumes their allowance.",
    quotes: [
      "Will I be billed for the whole hour each time I change the title?",
      "Can I try another framing without paying twice?",
    ],
  },
  {
    surface: 1,
    title: "Repeat scans consume extra inference minutes",
    kind: "margin_bleed",
    severity: "medium",
    seats: 4,
    summary: "Reopening an episode triggers another pass over the same transcript.",
    quotes: [
      "Every time I reopen a draft the clip finder starts again.",
      "Our producer and I ran the same episode together and used twice the credits.",
    ],
  },
  {
    surface: 2,
    title: "Captions overlap the bottom controls",
    kind: "ux_dropoff",
    severity: "low",
    seats: 3,
    summary: "Landscape caption margins carry over to portrait clips.",
    quotes: [
      "The last word in the caption sits under the share button.",
      "I move subtitles up before posting every clip.",
    ],
  },
  {
    surface: 3,
    title: "Review links expire before Monday",
    kind: "unmet_need",
    severity: "low",
    seats: 2,
    summary: "Guests receiving Friday previews miss the review window.",
    quotes: [
      "My guest saw the link on Monday and asked for a new one.",
      "We send weekend previews in a shared folder instead.",
    ],
  },
] as const;
export const annual = (seats: number) => seats * price * 12;
export const risk = issues.reduce(
  (n, x) => n + (["critical", "high"].includes(x.severity) ? annual(x.seats) : 0),
  0,
);
export const cohorts = [
  { segment: "Weekly podcasts", accounts: 30, returned30: 24, returned60: 21 },
  { segment: "Agency studios", accounts: 40, returned30: 22, returned60: 18 },
  { segment: "Solo creators", accounts: 50, returned30: 18, returned60: 14 },
];
export const retention =
  (100 * cohorts.reduce((n, x) => n + x.returned60, 0)) / cohorts.reduce((n, x) => n + x.accounts, 0);

export async function catalog(db: Client) {
  await insert(db, "workspaces", {
    id: workspace,
    slug: "cutroom",
    name: "Cutroom AI",
    settings: {
      demo_mode: true,
      seed,
      default_currency: "USD",
      attention_arr_threshold_cents: 200000,
      workspace_total_arr_usd: annual(surfaces.reduce((s, x) => s + x[4], 0)),
      default_gross_margin_target_pct: 70,
    },
  });
  await insert(db, "workspace_members", { id: id(3), user_id: owner, role: "owner" });
  for (const [i, [slug, name, type, score, seats, description]] of surfaces.entries()) {
    await insert(db, "product_surfaces", {
      id: id(11 + i),
      name,
      slug,
      description,
      surface_type: type,
      owner_user_id: owner,
      health_status: score < 70 ? "critical" : score < 85 ? "degraded" : "healthy",
      health_score: score,
      attributed_mrr_usd: seats * price,
      is_ai_powered: type === "ai_feature",
      route_patterns: ["/studio/" + slug + "/**"],
      repo_paths: ["src/" + slug + "/**"],
      slo_targets: {
        max_p95_latency_ms: type === "ai_feature" ? 2200 : 750,
        max_cls: 0.1,
        min_eval_pass_rate: 0.92,
        max_friction_rate_pct: 5,
      },
    });
  }
  for (const [i, [version_tag, commit_sha, title, surface, pr_number, age]] of releases.entries())
    await insert(db, "releases", {
      id: id(21 + i),
      version_tag,
      commit_sha,
      title,
      surface_id: id(11 + surface),
      pr_number,
      repo_full_name: "cutroom/studio",
      deployed_at: ago(age),
      author_handle: "alex",
      metadata: { files_changed: ["src/" + surfaces[surface][0] + "/index.ts"] },
    });
  for (const [i, [name, slug, role, unit, baseline, current, target, pql]] of [
    ["First export rate", "first-export-rate", "north_star", "percent", 24, 12.5, 25, "surface:first-export"],
    ["M3 retention", "m3-retention", "retention_cohort", "percent", 39, retention, 55, "type:adoption"],
    ["Gross margin", "gross-margin", "unit_economics", "percent", 78, 72, 80, "surface:clip-finder"],
    [
      "Exposed ARR",
      "exposed-arr",
      "guardrail",
      "usd",
      annual(21),
      risk,
      annual(12),
      "severity:(high OR critical)",
    ],
    ["Eval pass rate", "eval-pass-rate", "guardrail", "percent", 94, 88, 95, "type:eval_fail"],
  ].entries())
    await insert(db, "north_star_metrics", {
      id: id(31 + i),
      name,
      slug,
      tree_role: role,
      unit,
      baseline_value: baseline,
      current_value: current,
      target_value: target,
      pql_definition: pql,
      is_primary: i === 0,
      parent_metric_id: i === 0 ? null : id(31),
      direction: i === 3 ? "lower_is_better" : "higher_is_better",
      target_date: ago(-30).slice(0, 10),
      owner_user_id: owner,
    });
}
