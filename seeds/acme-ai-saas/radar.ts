import type { Client } from "../../packages/db/src/management.ts";
import { marketCitation, type UnicornCandidateInput, type PainSourceKind } from "@prodspan/idea-gtm/radar";
import { writeOpportunity } from "../../apps/api/src/radar-write.ts";

// Illustrative, clearly marked demo conversations only. Reserved hostnames
// prevent a sample quote being attributed to a real company or individual.
const examples = [
  {
    title: "Preview identity migrations",
    category: "Developer tools",
    persona: "Identity engineers",
    power: "switching_costs",
    problem: "A directory change can lock every administrator out at once.",
    why: "In April, directory vendors added read-only access to tenant permission maps.",
    wedge: "Replay the new access policy on a copy of the directory before the first live sign-in.",
    budget: "$42,000 a year in identity migration support",
    acv: 12000,
    accounts: 48000,
    expansion: 1.26,
    quotes: [
      "We keep a spare administrator account just to test every directory import.",
      "Half the team lost access when a role mapped to the wrong group.",
      "A rehearsal in staging still misses production role exceptions.",
      "We moved the cutover to midnight so we could unlock staff manually.",
      "Our checklist is six exports and a spreadsheet of every group.",
      "We would pay for a list of the people about to lose access.",
      "The migration service only covers one identity provider at a time.",
    ],
  },
  {
    title: "Catch duplicate usage charges",
    category: "B2B workflow",
    persona: "Billing operations",
    power: "process_power",
    problem: "Usage retries and delayed events make invoice reconciliation manual.",
    why: "In May, payment processors started including retry IDs in usage exports.",
    wedge: "Match every invoice line to its original event and stop duplicate charges before settlement.",
    budget: "$76,000 a year for invoice reconciliation",
    acv: 7600,
    accounts: 22000,
    expansion: 1.14,
    quotes: [
      "We check the daily meter against the payment ledger in Excel.",
      "A replay charged a customer twice and took six days to unwind.",
      "Support keeps asking engineering what a line on the bill means.",
      "We need a receipt for the original event before approving a refund.",
      "Our finance team checks three different IDs for the same usage.",
    ],
  },
  {
    title: "Trace a failed browser session",
    category: "Observability",
    persona: "Support engineering",
    power: "cornered_resource",
    problem: "Support tickets arrive without enough context to reproduce a failure.",
    why: "In March, managed browsers added per-tab diagnostics with local redaction.",
    wedge: "Join consented tab traces to an incident by release, without saving a screen recording.",
    budget: "$27,000 a year in replay subscriptions",
    acv: 4800,
    accounts: 14900,
    expansion: 1.09,
    quotes: [
      "We ask customers for a network export every single time.",
      "Our support plan blocks recording sessions on payment screens.",
      "I can reproduce it in one browser version but cannot tell which release broke it.",
      "Our agents copy the build number from the corner of each screenshot.",
      "The logs lose the browser context after a tab reload.",
      "We need a way to explain failed sessions without collecting customer text.",
    ],
  },
  {
    title: "Route accessibility fixes to owners",
    category: "Team collaboration",
    persona: "Design systems teams",
    power: "network_economies",
    problem: "Teams repeatedly file the same accessibility defect against different screens.",
    why: "In January, our component catalog added stable identifiers across web and desktop.",
    wedge: "Group violations by their source component and assign one fix to the team maintaining it.",
    budget: "$18,000 a year for recurring accessibility audits",
    acv: 2600,
    accounts: 9600,
    expansion: 1.02,
    quotes: [
      "Each audit restates the same broken menu in every section.",
      "I closed nine tickets after fixing a single focus trap.",
      "We manually group violations by the team maintaining a shared control.",
      "There is no way to see whether a fix reached the desktop build.",
      "The component name gets lost between the screenshot and the ticket.",
    ],
  },
  {
    title: "AI PDF summarizer",
    category: "Consumer utility",
    persona: "Students",
    power: null,
    problem: "Papers are hard to read.",
    why: "Everyone uses AI now.",
    wedge: "Summarize any PDF.",
    budget: "Unknown",
    acv: 69,
    accounts: 2400,
    expansion: 1,
    quotes: ["I want to get the main point of a long reading.", "Can I read a short version before class?"],
  },
  {
    title: "Export-aware retention alerts",
    category: "B2B workflow",
    persona: "Success leads",
    power: "process_power",
    problem: "Teams discover migrations only when an account cancels.",
    why: "In June, the usage feed added export history for each team workspace.",
    wedge: "Match repeat account exports to declining adoption before a renewal review.",
    budget: "$12,000 a year for customer monitoring",
    acv: 3400,
    accounts: 18000,
    expansion: 1.04,
    quotes: [
      "I only learn that a team left when a renewal fails.",
      "We track unusually large exports by hand every Friday.",
      "An export spike was the first sign of a mass migration.",
    ],
  },
] as const;
const kinds: PainSourceKind[] = [
  "github_pain_issue",
  "community_pain_thread",
  "marketplace_low_star",
  "human_ops_glue_job",
  "manual_pain_drop",
  "community_pain_thread",
  "incumbent_pricing_backlash",
];
const hosts = ["issues", "forum", "reviews", "careers", "interviews", "community", "pricing"];
export async function seedRadar(db: Client, workspaceId: string, surfaceId: string, userId: string) {
  const now = Date.now();
  for (const [n, item] of examples.entries()) {
    const catalyst = new Date(Date.UTC(new Date(now).getUTCFullYear(), [3, 4, 2, 0, 0, 5][n]!, 1));
    if (catalyst.getTime() > now) catalyst.setUTCFullYear(catalyst.getUTCFullYear() - 1);
    const input: UnicornCandidateInput = {
      title: item.title,
      category: item.category,
      problemStatement: item.problem,
      proposedSolution: item.wedge,
      whyNowCatalyst: item.why,
      catalystDate: item.power ? catalyst.toISOString().slice(0, 10) : undefined,
      whyNowHasDatedStructuralEvent: !!item.power,
      asymmetricWedge: item.wedge,
      incumbentCannibalizationProof: "",
      helmerPowerType: item.power,
      greenwaldBarrier: item.power ? "demand_side_captivity" : "none",
      buyerBudgetLine: item.budget,
      estimatedAcvUsd: item.acv,
      addressableAccountsCount: item.accounts,
      expansionMultiplierNrr: item.expansion,
      grossMarginEstimatePct: 76 - n * 3,
      categorySaturationLevel: item.power ? "fragmented_legacy" : "hyper_commoditized",
      requiresEnterpriseFieldSalesForFirst100: false,
      hasOrganicVisualOrShareableOutput: n === 3,
      hasReachableNicheCommunities: n === 0 || n === 2,
      estimatedCacPaybackMonths: [6, 8, 11, 5, 16, 4][n]!,
      singlePlatformDependencyRisk: n === 4,
      painCitations: item.quotes.map((text, index) =>
        marketCitation({
          sourceKind: kinds[index]!,
          text,
          sourceUrl: "https://" + hosts[index] + ".example/" + n + "/report/" + index,
          observedAt: new Date(now - (n + index * 4 + 2) * 86400000).toISOString(),
          manual: index === 4,
        }),
      ),
    };
    await writeOpportunity(db, workspaceId, userId, input, {
      demoSurface: surfaceId,
      slug: "demo-radar-" + n,
      persona: item.persona,
      companySize: item.power
        ? ["500–2,000", "100–500", "50–150", "200–500", "", "50–300"][n] + " employees"
        : undefined,
      createdAt: new Date(now - n * 86400000).toISOString(),
    });
  }
}
