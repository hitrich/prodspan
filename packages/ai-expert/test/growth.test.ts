import { randomUUID } from "node:crypto";
import type { AttributionRollup } from "@prodspan/db";
import {
  calculateClipFarmingEconomics,
  clipInput,
  generateGtmLaunchBlueprint,
  summarizeLaunch,
} from "@prodspan/idea-gtm/launch";
import { describe, expect, it } from "vitest";
import { cite, verifyCitations } from "../src/grounding/citation-verifier.js";
import { diagnoseTractionAndPivot, growthReply } from "../src/growth.js";
import { rankLaunchCampaigns, weeklyReport } from "../src/launch-read.js";
import { generateDecisionPlaybook } from "../src/playbooks.js";
import { Screen, ToolLedger } from "../src/tools.js";

const inputs = {
  category: "consumer",
  monthly_gtm_budget_usd: 3000,
  arpu_monthly_usd: 19,
  gross_margin_pct: 68,
};
const campaign: AttributionRollup = {
  campaign_id: randomUUID(),
  channel_type: "clip_farming_ugc",
  utm_campaign: "week_one",
  impressions: 80000,
  clicks: 1120,
  total_spend_usd: 300,
  landing_visits: 1120,
  signups: 100,
  hdyhau_signups: 11,
  activated_users: 9,
  paywall_views: 7,
  paid_conversions: 3,
  attributed_arr_usd: 684,
  effective_cac_usd: 100,
  viral_k_factor: 0.17,
  active_assets: 4,
  metric_events: 2,
  spend_events: 1,
  click_events: 1,
  impression_events: 2,
  funnel_events: 6,
  referral_events: 1,
};
describe("Growth director", () => {
  it("examines a new generic pitch without substituting a shortlist entry or inventing evidence", async () => {
    const ledger = new ToolLedger(() => {});
    const r = await growthReply(
      "",
      Screen.parse({}),
      "AI PDF Summarizer & Chat Assistant for Students",
      ledger,
      {},
    );
    expect(r.card).toMatchObject({ cardType: "unicorn_opportunity_card", passed: false, pain: 0 });
    expect(r.card.opportunityId).toBeUndefined();
    expect(ledger.trace[0]?.toolName).toBe("mine_unicorn_opportunities");
  });
  it("answers a standalone scenario without attaching unrelated workspace data or saving a plan", async () => {
    const ledger = new ToolLedger(() => {});
    const result = await growthReply(
      "",
      Screen.parse({}),
      "Plan a consumer video editor launch at $19/mo and 68% gross margin with a $3,000/mo GTM budget.",
      ledger,
      {},
    );
    const expected = calculateClipFarmingEconomics(clipInput(inputs));
    expect(result.card).toMatchObject({
      cardType: "gtm_launch_blueprint_card",
      scenario: true,
      price: 19,
      margin: 68,
      budget: 3000,
      motion: "Clips & creators",
      clips: expected.requiredClipsPerDay,
      cac: expected.effectiveCacUsd,
      payback: expected.cacPaybackMonths,
      observedCac: null,
    });
    expect(result.card.blueprintId).toBeUndefined();
    expect(result.card.inputs).toBeUndefined();
    expect(verifyCitations(result.text, ledger.citations).groundingVerdict).toBe("grounded");
    expect(ledger.citations[0]?.authoritativeNumbers).toContainEqual(
      expect.objectContaining({ label: "creator_cac", value: expected.effectiveCacUsd }),
    );
  });
  it("never infers a pivot from an empty cohort", () => {
    expect(diagnoseTractionAndPivot({})).toMatchObject({
      diagnosis: null,
      recommended_path: null,
      paths: [],
    });
  });
  it("uses the observed funnel for the weekly briefing and the engineering handoff", () => {
    const plan = generateGtmLaunchBlueprint(inputs);
    const summary = summarizeLaunch([campaign], inputs, { d30: 8 });
    const report = weeklyReport({
      blueprint: {
        ...plan,
        id: randomUUID(),
        target_entity_id: randomUUID(),
        target_entity_type: "strategic_bet",
        surface_id: randomUUID(),
        launch_target_date: null,
        status: "active_launch",
        tracking: [],
        updated_at: new Date().toISOString(),
      },
      summary,
      observed: true,
      share: 11,
      previousK: 0.12,
      campaigns: rankLaunchCampaigns([campaign], []),
      inputs,
    });
    expect(report.entry).toMatchObject({
      verdict: "product_bottleneck",
      cac: 100,
      k: 0.17,
      previousK: 0.12,
      share: 11,
    });
    expect(report.item.text).toContain("week_one");
    expect(report.evidence.sourceUri).toBe(report.item.href);
    const book = generateDecisionPlaybook(
      "gtm_launch_blueprint",
      report.entry.id,
      { ...plan, bottleneck_verdict: report.entry.verdict },
      report.evidence,
    );
    expect(book.verdict).toBe("iterate");
    expect(book.role_instructions.gtm_growth[0]?.title).toBe("Pause acquisition");
    expect(book.role_instructions.product_engineer[0]?.title).toBe("Repair activation");
    expect(book.agent_handoff_payload.execution_mode).toBe("plan_first_human_confirmed");
  });
  it("keeps the best and worst three measured campaigns and excludes indeterminate acquisition costs", () => {
    const list = [
      ...Array.from({ length: 8 }, (_, i) => ({
        ...campaign,
        campaign_id: String(i),
        effective_cac_usd: 8 - i,
      })),
      { ...campaign, effective_cac_usd: null },
      { ...campaign, effective_cac_usd: 0, spend_events: 0 },
      { ...campaign, effective_cac_usd: 0, paid_conversions: 0 },
    ];
    expect(rankLaunchCampaigns(list, []).map((c) => c.cac)).toEqual([1, 2, 3, 6, 7, 8]);
  });
  it("preserves external pain source identity and the pivot verdict", () => {
    const id = randomUUID();
    const proof = cite(
      "mkt",
      "market_opportunity",
      "ev_mkt_a28359bb2b66",
      "/radar",
      "The old export is missing.",
    );
    expect(proof.citationId).toBe("ev_mkt_a28359bb2b66");
    const book = generateDecisionPlaybook(
      "pivot_analysis",
      id,
      { traction_diagnosis: "no_pmf_value", title: "A private pilot" },
      proof,
    );
    expect(book).toMatchObject({ verdict: "pivot", horizon_days: 14 });
  });
});
