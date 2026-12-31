import { computeCanonicalSnapshotSha256 } from "../../packages/security/src/autonomy-policy.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { ago, json, sha } from "../fixture.ts";
import { annual, id, insert, issues, owner, workspace } from "./catalog.ts";
import { totals } from "./launch.ts";

export async function review(db: Client) {
  const evidence = issues.map((issue, i) => {
    const sourceId = id(101 + i);
    const authoritativeNumbers = [
      { label: "arr", entity: issue.title, value: annual(issue.seats), unit: "usd" },
    ];
    const hash = sha(json([sourceId, issue.summary, authoritativeNumbers]));
    return {
      citationId: "ev_sig_" + hash.slice(0, 12),
      sourceId,
      sourceUri: "/issues/" + sourceId,
      sourceKind: "clustered_issue",
      contentHash: hash,
      spanStart: null,
      spanEnd: null,
      queryRef: null,
      stalenessDays: 0,
      excerpt: issue.summary,
      epistemicClass: "observed_fact",
      verificationStatus: "verified",
      authoritativeNumbers,
    };
  });
  for (const [i, [table, entity, n, field, value, title, rationale]] of (
    [
      [
        "clustered_issues",
        "clustered_issue",
        101,
        "friction_category",
        "render_timeout",
        "Group the 92% stalls under render timeouts",
        "The preview plays, but the encoder waits for a second completion event.",
      ],
      [
        "strategic_bets",
        "strategic_bet",
        262,
        "duration_p90_days",
        11,
        "Allow two days for transcript review",
        "Editors need to check the suggested cuts against full interviews.",
      ],
      [
        "strategic_bets",
        "strategic_bet",
        263,
        "duration_p50_days",
        9,
        "Include a client approval pilot",
        "Have each agency sign off on two versions before shipping the receipt.",
      ],
    ] as const
  ).entries()) {
    const before = (
      await db.query("SELECT to_jsonb(t) AS record FROM " + table + " t WHERE id=$1 AND workspace_id=$2", [
        id(n),
        workspace,
      ])
    ).rows[0].record;
    await insert(db, "ai_mutation_ledger", {
      id: id(601 + i),
      target_entity_type: entity,
      target_entity_id: id(n),
      autonomy_tier: i === 0 ? "tier_2_strict_hitl" : "tier_0_suggest",
      tainted_context_warning: i === 0,
      title,
      rationale,
      origin_agent: "codex_cli",
      origin_agent_session_id: "cutroom-demo",
      human_sponsor_user_id: owner,
      before_snapshot: before,
      before_snapshot_sha256: computeCanonicalSnapshotSha256(before),
      patch_ops: json([{ op: "replace", path: "/" + field, value }]),
      created_at: ago(0.02 + i * 0.06),
      citations_json: json([evidence[i]]),
    });
  }
  const step = (title: string, concrete_action: string, done_criteria: string, estimated_hours: number) => [
    {
      title,
      concrete_action,
      done_criteria,
      estimated_hours,
      step_order: 1,
      citation_ids: [evidence[0]!.citationId],
    },
  ];
  await insert(db, "decision_playbooks", {
    id: id(651),
    created_by: owner,
    title: "Get the first vertical clip out of the editor",
    target_entity_type: "clustered_issue",
    target_entity_id: id(101),
    verdict: "iterate",
    horizon_days: 14,
    summary:
      totals("exports") +
      " of " +
      totals("signups") +
      " new editors exported a clip. Reproduce the stall, ship a resumable portrait render and measure activation before buying more traffic.",
    role_instructions_json: {
      pm_cpo: step(
        "Review the affected shows",
        "Ask the four studios which deadlines depend on the next export.",
        "Record a delivery date and source duration for each show.",
        2,
      ),
      product_engineer: step(
        "Resume a stalled render",
        "Simulate a delayed preview completion on a 60-minute two-track interview.",
        "One playable vertical clip downloads with its captions intact.",
        6,
      ),
      design_research: step(
        "Watch a producer export",
        "Observe five new editors go from episode upload to their first short.",
        "Four of five complete the export without assistance.",
        4,
      ),
      gtm_growth: step(
        "Hold new paid traffic",
        "Compare first export by campaign for seven days after the fix.",
        "Only propose resuming ads once activation reaches 20%.",
        2,
      ),
    },
    anti_thesis_risks: json([
      {
        risk: "A second issue may be hidden by the render failure.",
        severity: "medium",
        mitigation: "Check crop corrections on successful exports separately.",
        citation_ids: [evidence[0]!.citationId],
      },
    ]),
    kill_criteria_json: json([
      {
        condition: "Fewer than 15% of signups finish an export",
        checkpoint_days: 14,
        action_on_trigger: "Remove the new renderer and repeat the test.",
      },
    ]),
    citations_json: json([evidence[0]]),
    agent_handoff_payload: {
      target_repo_paths: ["src/first-export"],
      recommended_agents: ["codex_cli", "claude_code"],
      acceptance_evals: [
        {
          eval_id: "portrait-resume",
          assertion: "Download completes after one retry",
          verification_method: "playwright_e2e",
          pass_criterion: "One playable file with captions",
        },
        {
          eval_id: "single-render",
          assertion: "Concurrent callbacks reuse the render job",
          verification_method: "unit_test",
          pass_criterion: "Exactly one render job",
        },
      ],
    },
  });
}
