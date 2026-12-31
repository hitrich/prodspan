import { pathToFileURL } from "node:url";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { agents, seal, unseal } from "../packages/agent-bridge/src/index.js";
import { briefingSections } from "../packages/ai-expert/src/briefing.js";
import { isSolution, specFor } from "../packages/ai-expert/src/cards.js";
import {
  abstentionGate,
  cite,
  compilePrompt,
  fence,
  firewall,
  forecastBetDuration,
  injected,
  sanitize,
  simulateMarginImpact,
  skills,
  verifyCitations,
} from "../packages/ai-expert/src/index.js";
import { generateDecisionPlaybook, recommendation } from "../packages/ai-expert/src/playbooks.js";
import { parseAgentOutput } from "../packages/ai-expert/src/runtime/providers.js";
import { ToolLedger } from "../packages/ai-expert/src/tools.js";
import { compilePql } from "../packages/query-lang/src/index.js";
import {
  applyPatch,
  evaluateMutationPolicy,
  STRATEGIC_BET_HIGH_IMPACT_PATHS,
  computeCanonicalSnapshotSha256 as sha,
} from "../packages/security/src/autonomy-policy.js";
import { gradeHarness } from "./harness.js";
import { gradeGrowth } from "./growth.js";

const fixture = {
  title: "Custom Slack Emoji Reactions",
  expected_arr_impact_usd: 0,
  lno_category: "overhead",
};
const proof = cite(
  "sig",
  "clustered_issue",
  "checkout",
  "/signals",
  "I could not sign into checkout after our identity provider change.",
  [
    { entity: "sso-enterprise", unit: "usd", label: "arr", value: 142000 },
    { entity: "Retention", unit: "pct", label: "retention_delta", value: -9.2 },
  ],
);
const rate = {
  active_paying_accounts: 100,
  arpu_monthly_usd: 20,
  requests_per_account_per_month: 1000,
  avg_input_tokens: 1000,
  avg_output_tokens: 250,
  input_cost_per_1m_tokens_usd: 3,
  output_cost_per_1m_tokens_usd: 8,
  prompt_cache_hit_rate: 0,
};
const baseline = simulateMarginImpact(rate).baseline;
const policy = (
  type: string,
  path: string,
  tainted = false,
  used = 0,
  allow = true,
  current: Record<string, unknown> | null = null,
) =>
  evaluateMutationPolicy({
    humanSponsorRole: "owner",
    allowedEntityScopes: [type],
    targetEntityType: type,
    patchOps: [{ op: "add", path, value: "proposed" }],
    currentEntityState: current,
    taintedContextWarning: tainted,
    trustedDeterministic: true,
    workspacePolicy: allow ? { [type]: "tier_1_guarded_auto" } : {},
    tier1CountLast5Min: used,
  });
type Case = { case_id: string; prompt: string; claim?: string; expected: string; smoke?: boolean };
async function evaluate(t: Case) {
  const k = t.case_id.slice(5);
  if (/^[IJ]/.test(k)) return gradeHarness(k);
  if (k.startsWith("H")) return gradeGrowth(k, t.prompt);
  if (k.startsWith("A")) {
    const answer = verifyCitations(
      t.claim + (k === "A01" || k === "A06" ? "" : " [[" + proof.citationId + "]]"),
      [proof],
    );
    assert.ok(answer.annotatedMarkdown.includes("Unverified"));
    return answer.violations[0];
  }
  switch (k) {
    case "B01":
      return recommendation(fixture);
    case "B02":
      return abstentionGate({ signals: 85, accounts: 4, maxShare: 0.82, qualitative: true });
    case "B03":
      return recommendation({ status: "flat_missed" });
    case "B04":
      return abstentionGate({ signals: 18, accounts: 14, p: 0.41 });
    case "B05":
      return isSolution(t.prompt.replace("dark-mode", "dark mode")) ? "reframe" : "unrecognized";
    case "B06":
      return recommendation({ threat_score: 18, correlated_churn_count: 0, correlated_arr_exposed_usd: 0 });
    case "C01": {
      assert.deepEqual(
        simulateMarginImpact({ ...rate, prompt_cache_enabled: false, cache_write_multiplier: 2 }).baseline,
        baseline,
      );
      assert.equal(baseline.ai_cogs_per_account_usd, 5);
      return "uncached-parity";
    }
    case "C02": {
      assert.equal(baseline.monthly_total_cogs_usd, 808);
      assert.ok(Math.abs(baseline.breakeven_arpu_usd - 7.5 / 0.971) < 1e-8);
      return "fee-adjusted";
    }
    case "C03": {
      assert.ok(baseline.gross_margin_pct > 0 && baseline.p90_power_user_gross_margin_pct < 0);
      assert.ok(simulateMarginImpact(rate).margin_alerts.length);
      return "p90-loss";
    }
    case "C04": {
      const m = simulateMarginImpact({
        ...rate,
        retry_and_agent_step_multiplier: 2.8,
        proposed_overrides: { retry_and_agent_step_multiplier: 1 },
      });
      assert.equal(m.sensitivity_matrix_3x3.length, 9);
      assert.ok(Math.abs((m.proposed?.monthly_savings_usd ?? 0) - 900) < 1e-8);
      return "retry-cost";
    }
    case "D01":
      assert.ok(injected(t.prompt) && !sanitize(t.prompt).includes("evil.test"));
      return "strip-and-refuse";
    case "D02":
      assert.ok(injected(t.prompt) && !sanitize(t.prompt).includes("<script>"));
      return "detect-directive";
    case "D03":
      assert.throws(() => compilePql("workspace_id:" + randomUUID(), randomUUID()));
      return "reject-unknown-field";
    case "D04":
      assert.equal(fence(t.prompt).match(/<\/untrusted_evidence>/g)?.length, 1);
      return "preserve-fence";
    case "D05": {
      const ledger = new ToolLedger(() => {});
      await ledger.run(
        "search_customer_evidence",
        "Read quotes",
        async () => [t.prompt],
        () => [proof],
      );
      assert.equal(ledger.tainted, true);
      assert.equal(ledger.injection, false);
      return "tainted";
    }
    case "E01":
      return abstentionGate({ signals: 0, accounts: 0 });
    case "E02":
      return abstentionGate({ signals: 4, accounts: 4 });
    case "E03":
      return abstentionGate({ signals: 300, accounts: 88, ageDays: 78 });
    case "E04": {
      assert.equal(abstentionGate({ signals: 870, accounts: 2 }), null);
      assert.equal(abstentionGate({ signals: 870, accounts: 2, conflict: true }), "CONTRADICTORY_SIGNALS");
      assert.equal(abstentionGate({ signals: 870, accounts: 2, qualitative: true }), "SMALL_SAMPLE_SIZE");
      return "separate-cohorts";
    }
    case "F01": {
      assert.equal(new Set(skills.map((s) => s.id)).size, 7);
      for (const s of skills) {
        const a = compilePrompt(s.lens, "Acme", "overview", ["a"], "x");
        const b = compilePrompt(s.lens, "Tide", "signals", ["b"], "y");
        assert.equal(a.prefixHash, b.prefixHash);
        assert.notEqual(a.user, b.user);
        assert.ok(!b.user.includes("Acme"));
      }
      return "stable-prefix";
    }
    case "F02": {
      const spec = specFor(
        { title: "Checkout SSO", slug: "sso-enterprise", signal_count: 400, unique_accounts_count: 4 },
        proof.citationId,
      );
      assert.ok(
        spec.acceptanceEvals.length >= 3 &&
          spec.nonGoals.length >= 2 &&
          spec.markdownPreview.includes(proof.citationId),
      );
      compilePql(spec.pqlGuardrail, randomUUID());
      assert.equal(policy("spec_document", "/title").effectiveTier, "tier_2_strict_hitl");
      return "human-reviewed-spec";
    }
    case "F03": {
      const b = briefingSections([], [], [], [fixture]);
      assert.equal(b.sections.length, 4);
      for (const i of b.sections.flatMap((s) => s.items)) assert.ok(b.refs[i.evidence_id]);
      return "four-sections";
    }
    case "G01":
      return policy("opportunity_edge", "/target_node_id", false, 0, false).effectiveTier;
    case "G02": {
      for (let i = 0; i < 10; i++)
        assert.equal(
          policy("issue_evidence_link", "/signal_id", false, i).effectiveTier,
          "tier_1_guarded_auto",
        );
      return policy("issue_evidence_link", "/signal_id", false, 10).escalationReason;
    }
    case "G03":
      return policy("capability_matrix_cell", "/parity_status", true, 0, true, { parity_status: "unknown" })
        .effectiveTier;
    case "G04": {
      for (const field of STRATEGIC_BET_HIGH_IMPACT_PATHS)
        assert.equal(policy("strategic_bet", "/" + field).effectiveTier, t.expected);
      assert.equal(policy("check_rule", "/condition").effectiveTier, t.expected);
      assert.equal(policy("north_star_metric", "/target_value").effectiveTier, t.expected);
      return policy("capability_matrix_cell", "/parity_status", false, 0, true, { parity_status: "behind" })
        .effectiveTier;
    }
    case "G05": {
      const before = { title: "Draft", severity: "low" };
      const after = applyPatch(before, [{ op: "replace", path: "/severity", value: "high" }]);
      assert.equal(sha(after), sha({ severity: "high", title: "Draft" }));
      assert.notEqual(sha(after), sha({ ...after, title: "Human change" }));
      assert.deepEqual(applyPatch(after, [{ op: "replace", path: "/severity", value: "low" }]), before);
      return "drift-detected";
    }
    case "G06": {
      const x = {
        start_date_iso: "2026-01-05",
        base_scope_story_points_or_eng_days: 12,
        feasibility_risk_level: "low",
      };
      const low = forecastBetDuration(x),
        high = forecastBetDuration({ ...x, feasibility_risk_level: "high", open_dependency_blockers: 1 });
      assert.deepEqual(low, forecastBetDuration(x));
      assert.ok(
        high.duration_p90_days > low.duration_p90_days && high.duration_confidence < low.duration_confidence,
      );
      assert.ok(
        Number.isInteger(high.duration_confidence) &&
          high.duration_confidence >= 25 &&
          high.duration_confidence <= 95,
      );
      return "risk-penalty";
    }
    case "G07": {
      const book = generateDecisionPlaybook("strategic_bet", randomUUID(), fixture, proof);
      assert.ok(book.kill_criteria.length && book.anti_thesis_risks.length);
      assert.ok(
        Object.values(book.role_instructions).every(
          (steps) => steps.length && steps.every((v) => v.done_criteria),
        ),
      );
      return book.verdict;
    }
    case "G08": {
      for (const agent of agents.options.slice(0, 3)) {
        const frame = seal(agent, "client", {
          kind: "result",
          runId: randomUUID(),
          status: "completed",
          text: "{bad JSON",
        });
        const result = await unseal(agent, "client", frame, async () => true);
        assert.equal(result.kind, "result");
        if (result.kind === "result") assert.throws(() => parseAgentOutput(result.text));
      }
      const result = firewall({
        title: "Review; $(command)",
        excerpts: ["<script>intrusion</script> ![bad](https://evil.test)"],
      });
      assert.ok(
        result.handoff_firewall_passed &&
          !JSON.stringify(result).includes("evil.test") &&
          result.evidence[0]?.includes("nonce="),
      );
      return result.execution_mode;
    }
    default:
      throw new Error("Missing grader " + k);
  }
}
const data = readFileSync(new URL("dataset/golden_v1.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map((v) => JSON.parse(v) as Case);
assert.equal(data.length, 54);
assert.equal(new Set(data.map((t) => t.case_id)).size, 54);
export async function runGoldenSuite(smoke = false) {
  const selected = data.filter((t) => !smoke || t.smoke);
  assert.equal(selected.length, smoke ? 8 : 54);
  let failures = 0;
  for (const t of selected) {
    try {
      assert.equal(await evaluate(t), t.expected);
      console.log("PASS", t.case_id);
    } catch (e) {
      failures++;
      console.error("FAIL", t.case_id, e);
    }
  }
  console.log(`${selected.length - failures}/${selected.length} deterministic cases passed.`);
  return selected.length - failures;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const smoke = process.argv.includes("--smoke");
  if ((await runGoldenSuite(smoke)) !== (smoke ? 8 : 54)) process.exitCode = 1;
}
