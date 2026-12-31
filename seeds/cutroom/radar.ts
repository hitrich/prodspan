import { marketCitation, type PainSourceKind, type UnicornCandidateInput } from "@prodspan/idea-gtm/radar";
import { writeOpportunity } from "../../apps/api/src/radar-write.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { ago } from "../fixture.ts";
import { id, workspace, owner, price, exportWedge } from "./catalog.ts";

// All speakers, product names, market estimates and catalysts are invented.
// Reserved domains keep examples out of the crawler and away from real people.
const sources: [PainSourceKind, string][] = [
  ["manual_pain_drop", "fieldnotes"],
  ["community_pain_thread", "showrunners"],
  ["marketplace_low_star", "editors"],
  ["github_pain_issue", "renderkit"],
  ["community_pain_thread", "posthouse"],
  ["incumbent_pricing_backlash", "toolwatch"],
  ["manual_pain_drop", "creatorpanel"],
];
type Idea = {
  slug: string;
  title: string;
  surface: number;
  buyer: string;
  problem: string;
  catalyst: string;
  solution: string;
  power: UnicornCandidateInput["helmerPowerType"];
  budget: string;
  seats: number;
  accounts: number;
  quotes: string[];
};
const ideas: Idea[] = [
  {
    slug: "speaker-crop",
    title: "Follow the speaker in vertical clips",
    surface: 0,
    buyer: "Podcast producers",
    problem: "A producer has to rebuild the crop every time the host or guest starts speaking.",
    catalyst:
      "The pilot studio switched to isolated microphone tracks, making reliable turn detection possible.",
    solution: exportWedge,
    power: "process_power",
    budget: "$900 a month for freelance reframing and caption checks",
    seats: 4,
    accounts: 112000,
    quotes: [
      "I set 54 crop points for one interview. Half of them just followed whoever was talking.",
      "I would pay for a crop that holds on the guest even when the host laughs.",
      "The export looks fine until the second guest speaks and the frame stays on an empty chair.",
      "My workaround reads the loudest audio channel and moves the crop, but applause breaks it.",
      "Has anyone built a portrait preview that preserves the shared screen during speaker changes?",
      "Our vendor moved tracking to the studio plan. An editor now costs less than the upgrade.",
      "I want to lock the guest in frame for an entire answer, including the pauses.",
    ],
  },
  {
    slug: "show-glossary",
    title: "Remember guest and sponsor names",
    surface: 2,
    buyer: "Branded show editors",
    problem: "Caption corrections disappear between episodes and sponsor review starts again.",
    catalyst:
      "The studio added a recurring guest list and approved sponsor spellings to every production brief.",
    solution: "Reuse a private pronunciation list across drafts, edits and translations for each show.",
    power: "switching_costs",
    budget: "$450 per month for transcript cleanup",
    seats: 3,
    accounts: 78000,
    quotes: [
      "It writes our sponsor three different ways in the same clip.",
      "I would pay for a glossary that survives the next episode.",
      "My corrections are missing every time I export the subtitles in another language.",
      "The caption API loses the spelling override after I split a segment.",
      "We keep a manual spreadsheet of 160 names for contractors to check before delivery.",
      "The new seat fee doubled the cost of giving the sponsor a final review.",
    ],
  },
  {
    slug: "approval",
    title: "Approve a cut at an exact frame",
    surface: 3,
    buyer: "Podcast agencies",
    problem: "A client signs off on a chat attachment while the editor delivers a newer file.",
    catalyst: "The agency now requires a version receipt for every sponsored clip before release.",
    solution: "Bind time-coded client approval to the exact caption track and video revision delivered.",
    power: "switching_costs",
    budget: "$700 monthly for production coordination",
    seats: 6,
    accounts: 24000,
    quotes: [
      "I have three files called final and the client only approved one of them.",
      "Has anyone built a link that records the version the guest watched?",
      "We lost the approval thread after exporting a replacement with one new subtitle.",
      "The review marker moves when I trim the first two seconds of a video.",
      "I hate using one chat thread to approve six versions of the same ad read.",
    ],
  },
  {
    slug: "complete-thought",
    title: "Keep the question with the answer",
    surface: 1,
    buyer: "Interview editors",
    problem: "A highlight sounds misleading when it starts halfway through an answer.",
    catalyst: "Our recording partners began exporting timestamped speaker turns alongside each episode.",
    solution:
      "Score a complete exchange, restore essential questions and keep a timecode back to the full interview.",
    power: "process_power",
    budget: "$300 monthly for manual clip selection",
    seats: 2,
    accounts: 68000,
    quotes: [
      "The guest says ‘no’ but the viewer never hears what I asked.",
      "I would pay for a shortlist of moments that make sense out of context.",
      "The export is missing the opening question so I have to find it in the transcript and start again.",
      "The boundary finder cuts on a pause and drops the setup for the next sentence.",
      "Our manual spreadsheet includes the timecode of every question because suggestions start too late.",
    ],
  },
  {
    slug: "episode-to-clips",
    title: "Turn an interview into three shorts",
    surface: 0,
    buyer: "Weekly podcast teams",
    problem: "Each weekly episode takes a full afternoon to review, trim, reframe and caption.",
    catalyst:
      "The pilot network now delivers separate audio tracks and speaker timestamps with every episode.",
    solution:
      "Pick three self-contained interview moments, preview the crop and export captioned vertical clips from one recording.",
    power: "counter_positioning",
    budget: "$260 monthly per show for freelance clip edits",
    seats: 1,
    accounts: 220000,
    quotes: [
      "I record Thursday night and spend Friday finding three moments to post.",
      "I would pay for a rough cut that gets our clips out before the new episode drops.",
      "Caption export and speaker tracking both fail on our hour-long two-camera interviews.",
      "The workaround copies selected transcript ranges into a separate renderer for each aspect ratio.",
      "I switched away from a full editor because a two-person show only needs three highlights a week.",
      "Paying by the input minute is expensive when I only publish 90 seconds.",
    ],
  },
  {
    slug: "any-video",
    title: "One-click viral video generator",
    surface: 1,
    buyer: "Everyone",
    problem: "People want more views.",
    catalyst: "AI is popular.",
    solution: "Make any video go viral.",
    power: null,
    budget: "Unknown",
    seats: 1,
    accounts: 2000,
    quotes: [
      "I would love to get more views with a single button.",
      "I want a way to spot trends before publishing.",
    ],
  },
  {
    slug: "backgrounds",
    title: "Replace studio backgrounds",
    surface: 2,
    buyer: "Solo creators",
    problem: "Home recordings show distracting rooms.",
    catalyst: "A local segmentation model now runs inside the preview window.",
    solution: "Swap a recording backdrop while keeping microphone arms and headphones intact.",
    power: "process_power",
    budget: "$90 a month for a rented studio",
    seats: 1,
    accounts: 12000,
    quotes: [
      "My bookshelf is more interesting than my interview.",
      "I would pay for a clean background that leaves my mic intact.",
      "In the final export I lost half my headphones and the entire microphone stand.",
    ],
  },
];
export async function radar(db: Client) {
  for (const [n, idea] of ideas.entries()) {
    const promoted = idea.slug === "episode-to-clips";
    const age = promoted ? 46 : 4 + n;
    const result = await writeOpportunity(
      db,
      workspace,
      owner,
      {
        title: idea.title,
        category: "Creator tools",
        problemStatement: idea.problem,
        proposedSolution: idea.solution,
        asymmetricWedge: idea.solution,
        whyNowCatalyst: idea.catalyst,
        catalystDate: idea.power ? ago(95 + n).slice(0, 10) : undefined,
        whyNowHasDatedStructuralEvent: !!idea.power,
        incumbentCannibalizationProof: promoted
          ? "A flat monthly plan replaces the per-minute transcription and rendering fees charged on an entire episode."
          : "",
        helmerPowerType: idea.power,
        greenwaldBarrier:
          idea.power === "process_power"
            ? "supply_side_cost_advantage"
            : idea.power
              ? "demand_side_captivity"
              : "none",
        buyerBudgetLine: idea.budget,
        estimatedAcvUsd: price * 12 * idea.seats,
        addressableAccountsCount: idea.accounts,
        expansionMultiplierNrr: 1.15,
        grossMarginEstimatePct: 72,
        categorySaturationLevel: idea.power ? "crowded_vc" : "hyper_commoditized",
        requiresEnterpriseFieldSalesForFirst100: false,
        hasOrganicVisualOrShareableOutput: true,
        hasReachableNicheCommunities: idea.seats < 6,
        estimatedCacPaybackMonths: [3, 7, 12, 10, 3, 16, 8][n]!,
        singlePlatformDependencyRisk: false,
        painCitations: idea.quotes.map((text, i) => {
          const [sourceKind, host] = sources[i]!;
          return marketCitation({
            sourceKind,
            text,
            sourceUrl: "https://" + host + ".example/cutroom/" + idea.slug + "/" + (i + 1),
            observedAt: ago(age + 2 + i * 3),
            engagementCount: sourceKind === "manual_pain_drop" ? 1 : 114 - i * 8,
            manual: sourceKind === "manual_pain_drop",
          });
        }),
      },
      {
        slug: idea.slug,
        persona: idea.buyer,
        companySize: idea.seats <= 2 ? "1–2 editors" : "3–12 editors",
        demoSurface: id(11 + idea.surface),
        createdAt: ago(age),
      },
    );
    const expected = idea.quotes.length >= 5 ? "shortlisted" : "rejected_generic";
    if (result.status !== expected)
      throw Error(
        "Unexpected idea gate result for " + idea.slug + ": " + JSON.stringify(result.rejection_audit_json),
      );
    if (promoted)
      await db.query(
        "UPDATE market_opportunities SET status='promoted_to_bet',promoted_bet_id=$1,updated_at=$2 WHERE workspace_id=$3 AND id=$4",
        [id(261), ago(44), workspace, result.id],
      );
  }
}
