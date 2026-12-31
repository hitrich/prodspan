import type { Client } from "../../packages/db/src/management.ts";
import { ago, json, sha } from "../fixture.ts";
import { annual, exportWedge, id, insert, issues, owner, surfaces } from "./catalog.ts";

// Each branch carries its own evidence, experiment and stop condition.
const bets = [
  [
    "Turn an interview into three shorts",
    "Deliver the first clip",
    "Export the first three clips without a timeline",
    "Test the portrait preset on ten long interviews",
    "in_delivery",
    "now",
    0,
    4,
    7,
    92,
    "Fewer than 20% of new editors export after 14 days.",
  ],
  [
    "Keep the host’s question",
    "Make highlights understandable",
    "Restore missing context before a clip",
    "Blind review 50 clips with their original episodes",
    "committed",
    "now",
    1,
    5,
    9,
    85,
    "More than five of 50 clips still omit essential context.",
  ],
  [
    "Save an approval receipt",
    "Never publish an unapproved version",
    "Attach approval to the exact render",
    "Run a sponsor handoff with three agencies",
    "discovery",
    "next",
    2,
    8,
    13,
    66,
    "Fewer than two agencies request a second review.",
  ],
  [
    "Preserve guest spellings",
    "Keep the sponsor name correct",
    "Apply a show glossary after each trim",
    "Trim a captioned episode five times",
    "risk_review",
    "next",
    3,
    3,
    6,
    78,
    "A saved spelling changes in any of the five edits.",
  ],
  [
    "Lock the speaker crop",
    "Keep the guest in frame",
    "Hold a chosen speaker through interruptions",
    "Try the lock on a roundtable recording",
    "draft",
    "later",
    4,
    6,
    11,
    61,
    "Editors still set more than three manual crops per minute.",
  ],
  [
    "Show the minute balance",
    "Make upgrade costs predictable",
    "Show the remaining allowance before rendering",
    "Compare checkout completion for repeat editors",
    "draft",
    "later",
    5,
    2,
    4,
    58,
    "Trial upgrades remain flat after 100 checkout visits.",
  ],
  [
    "Reuse episode analysis",
    "Cut duplicate AI work",
    "Reuse scores for unchanged source segments",
    "Compare the cost of two scans of the same interview",
    "committed",
    "now",
    6,
    4,
    8,
    87,
    "A repeat scan consumes more than half the initial compute.",
  ],
  [
    "Guest review links",
    "Approve a preview without a login",
    "Send an expiring guest link",
    "Measure the number of trials reaching export",
    "verified_win",
    "completed",
    8,
    3,
    5,
    82,
    "Review turnaround stays above two working days.",
  ],
] as const;
export async function strategy(db: Client) {
  await insert(db, "opportunity_nodes", {
    id: id(201),
    node_kind: "desired_outcome",
    title: "Get 25% of new editors to a first export",
    north_star_metric_id: id(31),
    canvas_position: { x: 0, y: 0 },
    owner_user_id: owner,
  });
  for (const [
    i,
    [title, goal, solution, test, status, horizon, issueIndex, p50, p90, confidence, kill],
  ] of bets.entries()) {
    const issue = issues[issueIndex]!;
    const surface = id(11 + issue.surface),
      arr = annual(issue.seats);
    const shipped = horizon === "completed";
    const node = id(203 + 3 * i);
    const evidence = [id(101 + issueIndex)];
    for (const [level, kind] of (["opportunity", "solution", "assumption_test"] as const).entries()) {
      const n = 202 + 3 * i + level;
      await insert(db, "opportunity_nodes", {
        id: id(n),
        node_kind: kind,
        surface_id: surface,
        surface_ids: [surface],
        north_star_metric_id: id(31),
        title: [goal, solution, test][level],
        description: issue.summary + " " + test + ".",
        owner_user_id: owner,
        evidence_summary: {
          unique_accounts: issueIndex === 2 ? 3 : issue.quotes.length,
          affected_arr_usd: arr,
          confidence_score: confidence,
        },
        canvas_position: { x: (level + 1) * 320, y: (i - 3) * 132 },
      });
      await insert(db, "opportunity_edges", {
        id: id(230 + i * 3 + level),
        source_node_id: level === 0 ? id(201) : id(n - 1),
        target_node_id: id(n),
        edge_kind: ["decomposes_into", "addressed_by", "validated_by"][level],
      });
    }
    const risks = Object.fromEntries(
      ["value", "usability", "feasibility", "viability"].map((key, n) => [
        key,
        {
          rating: n === 1 && i === 0 ? "high" : status === "draft" ? "unvalidated" : "medium",
          rationale: [issue.quotes[0], test + ".", issue.summary, kill][n],
          evidence_refs: evidence,
        },
      ]),
    );
    const baseline = shipped ? 18 : 12.5;
    await insert(db, "strategic_bets", {
      id: id(261 + i),
      bet_code: "BET-" + String(i + 1).padStart(3, "0"),
      surface_id: surface,
      opportunity_node_id: node,
      north_star_metric_id: id(31),
      title,
      summary: solution + ". " + test + ".",
      status,
      roadmap_horizon: horizon,
      lno_category: "leverage",
      confidence_score: confidence,
      expected_arr_impact_usd: arr,
      estimated_effort_days: p50 + 1,
      estimated_duration_days: p50,
      duration_p50_days: p50,
      duration_p90_days: p90,
      duration_confidence: confidence,
      ai_duration_rationale:
        "Based on the previous two editor releases, including a full episode render test.",
      hypothesis: {
        statement: solution + " so a producer can " + goal.toLowerCase() + ".",
        target_segment: issue.surface === 3 ? "Agency studios" : "Weekly podcasts",
        expected_behavior_change: goal,
        metric_slug: "first-export-rate",
        baseline,
        target_delta: i === 0 ? 12.5 : 3,
        kill_criteria: kill,
      },
      cagan_four_risks: risks,
      owner_user_id: owner,
      target_ship_date: ago(shipped ? 42 : -p50).slice(0, 10),
      shipped_at: shipped ? ago(42) : null,
      shipped_release_id: shipped ? id(24) : null,
      created_at: ago(shipped ? 46 : i === 0 ? 44 : 12 - i),
      success_criteria: json(
        [7, 30, 90].map((checkpoint_days, j) => ({
          checkpoint_days,
          metric_slug: "first-export-rate",
          baseline,
          target: baseline + (i === 0 ? [7.5, 12.5, 15][j]! : [1, 3, 4][j]!),
          pql_query: "surface:" + surfaces[issue.surface][0],
        })),
      ),
      outcome_ledger: json(
        shipped
          ? [
              {
                checkpoint_days: 7,
                evaluated_at: ago(35),
                actual_value: 20,
                target_value: 19,
                verdict: "verified_win",
                notes: "Guests opened the review link without an account.",
              },
              {
                checkpoint_days: 30,
                evaluated_at: ago(12),
                actual_value: 24,
                target_value: 21,
                verdict: "verified_win",
                notes: "Repeat producers returned to export approved cuts.",
              },
            ]
          : [],
      ),
    });
    if (i === 0)
      await insert(db, "spec_documents", {
        id: id(270),
        author_user_id: owner,
        slug: "first-export",
        surface_id: surface,
        bet_id: id(261),
        opportunity_node_id: node,
        title: "Follow the speaker in vertical clips",
        content_markdown:
          exportWedge + "\n\nResume the last frame after a failed render. Preserve the caption track.",
        linked_issue_ids: [id(101), id(105)],
        cagan_four_risks: risks,
        acceptance_evals: json([
          {
            eval_id: "portrait-resume",
            description: "Resume a 60-minute interview",
            binary_pass_criteria: "Exactly one playable portrait file.",
          },
        ]),
      });
  }
  for (const [i, [name, slug, metric, observed, limit, threshold]] of [
    ["First clip export rate", "first-export", "funnel_conversion_rate", 12.5, 15, 20],
    ["Context preserved in highlights", "clip-finder", "ai_eval_pass_rate_pct", 88, 90, 93],
    ["Clip finder margin", "clip-finder", "ai_gross_margin_pct", 72, 55, 65],
  ].entries()) {
    const firing = i < 2;
    const surface_id = id(i === 0 ? 11 : 12);
    const severity = i === 0 ? "critical" : "high";
    const query = "surface:" + slug;
    const fingerprint = sha(String(name));
    await insert(db, "check_rules", {
      id: id(281 + i),
      name,
      rule_type: "threshold_ratio",
      pql_query: query,
      surface_id,
      severity,
      condition: {
        metric,
        comparator: "lt",
        degraded_threshold: threshold,
        critical_threshold: limit,
        min_samples: 10,
      },
      current_state: firing ? "firing" : "ok",
      created_by: owner,
      last_fired_at: ago(firing ? 0.04 + i / 10 : 9),
      last_evaluated_at: ago(0.02),
    });
    await insert(db, "check_rule_states", {
      rule_id: id(281 + i),
      fingerprint,
      state: firing ? "firing" : "ok",
      last_value: observed,
      last_sample_count: i === 0 ? 576 : 525,
      active_alert_id: firing ? id(300 + i) : null,
    });
    await insert(db, "alert_events", {
      id: id(300 + i),
      check_rule_id: id(281 + i),
      surface_id,
      fingerprint,
      dedupe_key: "cutroom-" + i,
      severity,
      status: firing ? "firing" : "resolved",
      title: name,
      triggered_value: firing ? observed : 52,
      threshold_value: limit,
      explorer_deep_link_pql: query,
      fired_at: ago(firing ? 0.04 + i / 10 : 9),
      resolved_at: firing ? null : ago(8),
      culprit_release_sha: i === 0 ? "bc64e17" : "920cb31",
    });
  }
  for (const [name, pql_query] of [
    ["Failed exports", "surface:first-export type:friction"],
    ["Clip quality", "surface:clip-finder type:eval_fail"],
    ["Creator feedback", "type:feedback"],
  ])
    await insert(db, "saved_views", {
      name,
      route: "/signals",
      owner_user_id: owner,
      pql_query,
      view_config: { range: "7d", mode: "raw_signals" },
    });
}
