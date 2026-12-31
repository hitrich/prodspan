import type { Client } from "../../packages/db/src/management.ts";
import { id, owner, ago, insert, json, sha, surfaces } from "./catalog.ts";

const branches = [
  [
    "Buy seats without signing in twice",
    "Keep the SAML callback in one session",
    "Replay a checkout against Okta",
    3,
  ],
  ["Use AI profitably", "Cap duplicate assistant requests", "Shadow retries for a week", 2],
  ["Manage identity at scale", "Sync directory memberships via SCIM", "Pilot group sync in a sandbox", 3],
  ["Reduce first-run effort", "Preview imports before setup", "Test five sample workspaces", 0],
  ["Help teams celebrate", "Custom Slack Emoji Reactions", "Measure demand in a fake door", 0],
  ["Renew by invoice", "Streamline annual billing", "Compare renewal completion", 1],
  ["Trust generated answers", "Sources on every reply", "Audit a sample of long answers", 2],
] as const;
const bets = [
  ["Fix Checkout SSO redirects", "in_delivery", "now", 142000, 6, 9, 88],
  ["Bound Copilot retries", "committed", "now", 83000, 9, 15, 83],
  ["Enterprise directory sync", "discovery", "next", 96000, 22, 37, 57],
  ["Preview workspace imports", "flat_missed", "completed", 8600, 12, 18, 72],
  ["Custom Slack Emoji Reactions", "draft", "later", 0, 7, 13, 25],
  ["Annual plan renewal flow", "risk_review", "next", 8200, 15, 26, 62],
] as const;

export async function strategy(db: Client) {
  await insert(db, "opportunity_nodes", {
    id: id(201),
    node_kind: "desired_outcome",
    title: "Grow weekly active teams to 1,500",
    north_star_metric_id: id(31),
    canvas_position: { x: 0, y: 0 },
    owner_user_id: owner,
  });
  for (const [index, branch] of branches.entries()) {
    const surface = id(11 + branch[3]);
    const bet = bets[index];
    for (const [level, kind] of (["opportunity", "solution", "assumption_test"] as const).entries()) {
      const key = 202 + index * 3 + level;
      await insert(db, "opportunity_nodes", {
        id: id(key),
        surface_id: surface,
        surface_ids: [surface],
        north_star_metric_id: id(31),
        node_kind: kind,
        title: branch[level],
        description: branch[0] + ". " + branch[2] + ".",
        owner_user_id: owner,
        evidence_summary: {
          unique_accounts: index === 4 ? 0 : 4,
          affected_arr_usd: bet?.[3] ?? 21750,
          confidence_score: bet?.[6] ?? 71,
        },
        canvas_position: { x: (level + 1) * 320, y: (index - 3) * 132 },
      });
      await insert(db, "opportunity_edges", {
        id: id(230 + index * 3 + level),
        source_node_id: level === 0 ? id(201) : id(key - 1),
        target_node_id: id(key),
        edge_kind: ["decomposes_into", "addressed_by", "validated_by"][level],
      });
    }
    if (!bet) continue;
    const [title, status, horizon, arr, p50, p90, confidence] = bet;
    const shipped = index === 3;
    const query = "surface:" + surfaces[branch[3]].slug;
    const hypothesis = {
      statement: `If we ${branch[1].toLowerCase()}, more teams will ${branch[0].toLowerCase()}.`,
      target_segment: index === 4 ? "smb" : "enterprise",
      expected_behavior_change: branch[0],
      metric_slug: "weekly-active-teams",
      baseline: 1240,
      target_delta: 120,
      kill_criteria: "Stop if weekly active teams do not improve by 5% after 30 days.",
    };
    const risks = Object.fromEntries(
      ["value", "usability", "feasibility", "viability"].map((key, n) => [
        key,
        {
          rating: index === 4 ? "unvalidated" : index === 2 && n === 2 ? "high" : "medium",
          rationale: branch[2],
          evidence_refs: index === 4 ? [] : [id(101 + index)],
        },
      ]),
    );
    await insert(db, "strategic_bets", {
      id: id(261 + index),
      bet_code: "BET-" + String(index + 1).padStart(3, "0"),
      surface_id: surface,
      opportunity_node_id: id(203 + index * 3),
      north_star_metric_id: id(31),
      title,
      summary: branch[0] + ". " + branch[2] + ".",
      status,
      roadmap_horizon: horizon,
      lno_category: index === 4 ? "overhead" : "leverage",
      confidence_score: confidence,
      expected_arr_impact_usd: arr,
      estimated_effort_days: p50 + 2,
      estimated_duration_days: p50,
      duration_p50_days: p50,
      duration_p90_days: p90,
      duration_confidence: confidence,
      ai_duration_rationale: "Historical delivery range for similar work with two engineers.",
      hypothesis,
      cagan_four_risks: risks,
      owner_user_id: owner,
      target_ship_date: ago(shipped ? 44 : -p50).slice(0, 10),
      shipped_at: shipped ? ago(44) : null,
      shipped_release_id: shipped ? id(23) : null,
      success_criteria: json(
        [7, 30, 90].map((checkpoint_days, n) => ({
          checkpoint_days,
          metric_slug: "weekly-active-teams",
          baseline: 1240,
          target: 1280 + n * 80,
          pql_query: query,
        })),
      ),
      outcome_ledger: json(
        shipped
          ? [
              {
                checkpoint_days: 7,
                evaluated_at: ago(37),
                actual_value: 1290,
                target_value: 1280,
                verdict: "verified_win",
                notes: "Early adoption improved.",
              },
              {
                checkpoint_days: 30,
                evaluated_at: ago(14),
                actual_value: 1246,
                target_value: 1360,
                verdict: "flat_missed",
                notes: "The early lift faded when trial imports expired.",
              },
            ]
          : [],
      ),
      created_at: ago(shipped ? 59 : 15 - index),
    });
  }

  for (const [i, name, rule, query, surface, severity, condition, value, threshold] of [
    [
      0,
      "Checkout SSO conversion",
      "threshold_ratio",
      "surface:sso-enterprise",
      14,
      "critical",
      {
        metric: "funnel_conversion_rate",
        comparator: "lt",
        degraded_threshold: 72,
        critical_threshold: 68,
        min_samples: 1,
      },
      65.4,
      68,
    ],
    [
      1,
      "Copilot gross margin floor",
      "threshold_ratio",
      "surface:ai-copilot",
      13,
      "critical",
      {
        metric: "ai_gross_margin_pct",
        comparator: "lt",
        degraded_threshold: 62,
        critical_threshold: 55,
        min_samples: 1,
      },
      48,
      55,
    ],
    [
      2,
      "Competitor churn overlap",
      "competitor_trigger",
      "competitor:rivalflow",
      14,
      "high",
      { metric: "competitor_threat_score", min_threat_score: 60, critical_threshold: 85 },
      91,
      85,
    ],
    [
      3,
      "D30 adoption guardrail",
      "bet_outcome_guardrail",
      "surface:onboarding",
      11,
      "medium",
      { metric: "bet_progress_pct", final_miss_tolerance_pct: 85, d7_early_warning_min_progress_pct: 40 },
      5,
      85,
    ],
  ] as const) {
    await insert(db, "check_rules", {
      id: id(281 + i),
      name,
      rule_type: rule,
      pql_query: query,
      surface_id: id(surface),
      severity,
      condition,
      linked_bet_id: i === 3 ? id(264) : null,
      current_state: i < 2 ? "firing" : "ok",
      created_by: owner,
      last_fired_at: ago(i < 2 ? 0.025 * (i + 1) : i * 2),
      last_evaluated_at: ago(0.002),
    });
    const fingerprint = sha(name);
    await insert(db, "check_rule_states", {
      rule_id: id(281 + i),
      fingerprint,
      state: i < 2 ? "firing" : "ok",
      last_value: value,
      last_sample_count: 412,
      active_alert_id: i < 2 ? id(300 + i * 3) : null,
    });
    for (let n = 0; n < (i === 0 ? 3 : 2); n++) {
      const active = n === 0 && i < 2;
      const age = active ? 0.025 * (i + 1) : 4 + 7 * n + i;
      await insert(db, "alert_events", {
        id: id(300 + i * 3 + n),
        check_rule_id: id(281 + i),
        surface_id: id(surface),
        fingerprint,
        dedupe_key: name + "-" + n,
        severity,
        status: active ? "firing" : "resolved",
        title: name,
        triggered_value: value,
        threshold_value: threshold,
        explorer_deep_link_pql: query,
        fired_at: ago(age),
        resolved_at: active ? null : ago(age - 1),
        culprit_release_sha: i < 2 ? "8f3c91a" : null,
      });
    }
  }
  for (const [name, q] of [
    ["Enterprise friction", "segment:enterprise type:friction"],
    ["Copilot failures", "surface:ai-copilot type:eval_fail"],
  ]) {
    await insert(db, "saved_views", {
      name,
      route: "/signals",
      owner_user_id: owner,
      pql_query: q,
      view_config: { range: "7d", mode: "raw_signals" },
    });
  }
}
