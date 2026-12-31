import { computeCanonicalSnapshotSha256 } from "../../packages/security/src/autonomy-policy.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { id, owner, ago, insert, json, issues, sha } from "./catalog.ts";

export async function intelligence(db: Client) {
  const evidence = issues.map(([title, , arr, , , summary], index) => {
    const sourceId = id(101 + index);
    const authoritativeNumbers = [{ label: "arr", entity: title, value: arr, unit: "usd" }];
    const contentHash = sha(json([sourceId, summary, authoritativeNumbers]));
    return {
      citationId: "ev_sig_" + contentHash.slice(0, 12),
      sourceId,
      sourceUri: "/issues/" + sourceId,
      sourceKind: "clustered_issue",
      contentHash,
      spanStart: null,
      spanEnd: null,
      queryRef: null,
      stalenessDays: 0,
      excerpt: summary,
      epistemicClass: "observed_fact",
      verificationStatus: "verified",
      authoritativeNumbers,
    };
  });
  const first = evidence[0];
  if (!first) throw new Error("No evidence for demo playbook");
  for (const [i, table, entity, key, path, value, title, why, tainted] of [
    [
      0,
      "clustered_issues",
      "clustered_issue",
      101,
      "friction_category",
      "authentication",
      "Classify the Checkout loop as authentication friction",
      "The sign-in callback precedes every failed Checkout session.",
      true,
    ],
    [
      1,
      "north_star_metrics",
      "north_star_metric",
      33,
      "target_value",
      71,
      "Restore the previous Copilot margin target",
      "First recover the 71% pre-release margin before asking the team to exceed it.",
      true,
    ],
    [
      2,
      "strategic_bets",
      "strategic_bet",
      263,
      "duration_p90_days",
      41,
      "Allow four more days for directory sync",
      "The pilot requires an additional integration review.",
      false,
    ],
  ] as const) {
    const { rows } = await db.query(`SELECT to_jsonb(t) AS record FROM ${table} t WHERE id=$1`, [id(key)]);
    const before = rows[0].record;
    await insert(db, "ai_mutation_ledger", {
      id: id(601 + i),
      target_entity_type: entity,
      target_entity_id: id(key),
      autonomy_tier: tainted ? "tier_2_strict_hitl" : "tier_0_suggest",
      tainted_context_warning: tainted,
      title,
      rationale: why,
      origin_agent: "codex_cli",
      origin_agent_session_id: "demo-seed",
      human_sponsor_user_id: owner,
      before_snapshot: before,
      before_snapshot_sha256: computeCanonicalSnapshotSha256(before),
      patch_ops: json([{ op: "replace", path: "/" + path, value }]),
      created_at: ago(0.02 + i * 0.07),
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
      citation_ids: [first.citationId],
    },
  ];
  await insert(db, "decision_playbooks", {
    id: id(651),
    created_by: owner,
    title: "Restore Checkout for enterprise SSO",
    target_entity_type: "clustered_issue",
    target_entity_id: id(101),
    verdict: "iterate",
    horizon_days: 7,
    summary:
      "Reproduce the callback loop in a test tenant. Release a fix to a small cohort and verify completion before expanding.",
    role_instructions_json: {
      pm_cpo: step(
        "Confirm renewal deadlines",
        "Ask the four affected accounts for their procurement deadline.",
        "Renewal dates are recorded for each account.",
        2,
      ),
      product_engineer: step(
        "Reproduce the callback loop",
        "Compare sign-in callbacks before and after release 8f3c91a.",
        "One test reproduces the failed redirect and passes with the correction.",
        4,
      ),
      design_research: step(
        "Observe a new checkout",
        "Walk through Checkout with two enterprise admins.",
        "Both complete the purchase without repeated authentication.",
        3,
      ),
    },
    anti_thesis_risks: json([
      {
        risk: "An identity provider change may also have caused the loop.",
        severity: "medium",
        mitigation: "Compare callbacks with a second identity provider.",
        citation_ids: [first.citationId],
      },
    ]),
    kill_criteria_json: json([
      {
        condition: "Checkout conversion stays below 72%",
        checkpoint_days: 7,
        action_on_trigger: "Revert the change and inspect identity-provider configuration.",
      },
    ]),
    citations_json: json([first]),
    agent_handoff_payload: {
      target_repo_paths: ["src/sso-enterprise"],
      recommended_agents: ["codex_cli", "claude_code"],
      acceptance_evals: [
        {
          eval_id: "sso-loop",
          assertion: "No second redirect",
          verification_method: "unit_test",
          pass_criterion: "One callback per session",
        },
        {
          eval_id: "checkout",
          assertion: "Checkout completes",
          verification_method: "playwright_e2e",
          pass_criterion: "A test customer reaches confirmation",
        },
      ],
    },
  });
}
