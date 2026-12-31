import type { Row } from "./runtime/store.js";

const work = {
  clip_farming_ugc: [
    "Compare two original clips",
    "Plan two to three original clips per day for the first two weeks. Warm creator accounts for five to seven days and require paid partnership disclosure.",
    "The tracker assigns a creator, hook, disclosure and original asset to each post.",
  ],
  paid_performance: [
    "Test paid acquisition",
    "Tag each creative and cap each test until gross-margin payback and holdout results support expansion.",
    "A paid cohort has a measured cost per conversion and an agreed stop price.",
  ],
  plg_viral_loop: [
    "Test the referral loop",
    "Offer a voluntary, attributed share action after the first successful outcome. Compare invites with activations.",
    "A referred account reaches its first outcome and neither partner receives duplicate credit.",
  ],
  devrel_oss_clg: [
    "Reproduce the benchmark",
    "Record a short working demo and invite developers to rerun it on their own data.",
    "Independent developers can reproduce the result and the setup time is recorded.",
  ],
  founder_build_in_public: [
    "Recruit a first cohort",
    "Share the concrete trade-off in the build log and ask a narrow buyer segment for a trial.",
    "Trials have named owners and a date to review retention.",
  ],
  programmatic_seo_geo: [
    "Check discovery intent",
    "Map a recurring comparison question to an evidence-backed page with one working example.",
    "Track the source query through the first useful action.",
  ],
  outbound_enterprise: [
    "Reach affected buyers",
    "Identify accounts with a recent migration trigger. Offer a short paid trial against their current workflow.",
    "Log accepted trials and explicit refusals separately.",
  ],
} as const;

type Step = (
  index: number,
  title: string,
  action: string,
  done: string,
) => {
  step_order: number;
  title: string;
  concrete_action: string;
  done_criteria: string;
  estimated_hours: null;
  citation_ids: string[];
};

export function growthWork(record: Row, step: Step, paused: boolean) {
  const motion = String(record.primary_gtm_motion);
  const clip = motion === "clip_farming_ugc";
  const blocked =
    paused ||
    record.bottleneck_verdict === "product_bottleneck" ||
    record.traction_diagnosis === "no_pmf_value" ||
    record.traction_diagnosis === "broken_usability";
  const plan = Object.hasOwn(work, motion) ? work[motion as keyof typeof work] : undefined;
  const trial = plan
    ? step(1, plan[0], plan[1], plan[2])
    : step(
        1,
        "Choose an audience",
        "Match retained accounts to the target segment and interview buyers about the task they replaced.",
        "The campaign brief names the buyer, the paid workaround and the first outcome.",
      );
  return [
    blocked
      ? step(
          1,
          "Pause acquisition",
          "Keep new campaign spend on hold. Review activation and retention with the affected cohort.",
          "The owner has recorded the stop decision and the metric required to resume.",
        )
      : trial,
    clip
      ? step(
          2,
          "Verify creator payouts",
          "Set a $1–$3 bounty per thousand qualified views. Require 5,000 views, at least 60% eligible geography, 1.5% likes and a visible #ad or #partner label.",
          "A reviewer verifies unique files, views, region, engagement and a payout cap before release.",
        )
      : step(
          2,
          "Trace a signup",
          "Check the original campaign, optional self-reported discovery source and first meaningful event together.",
          "Attributed and self-reported conversions reconcile without double-counting.",
        ),
    step(
      3,
      "Clear launch blockers",
      "Assign billing, tax, consent, welcome email, support, community and creator payout checks.",
      "Each open check has a person responsible and a due date before launch.",
    ),
  ];
}

export function growthEngineering(record: Row, step: Step) {
  const motion = String(record.primary_gtm_motion);
  const blocked =
    record.bottleneck_verdict === "product_bottleneck" || record.traction_diagnosis === "broken_usability";
  return [
    blocked
      ? step(
          1,
          "Repair activation",
          "Reproduce the largest loss from signup through activation or payment. Test one reversible fix behind a flag with a matched holdout.",
          "The fix improves activation without reducing paid conversion.",
        )
      : step(
          1,
          "Trace the landing page",
          "Match the landing page to the campaign promise. Preserve utm_source, utm_campaign, clip_id and creator_handle through signup.",
          "A test registration produces one attributed signup from the original source.",
        ),
    step(
      2,
      "Ask how customers found us",
      "After signup offer a skippable discovery-source question. Record a redacted acquisition_funnel_drop event via the server-side attribution endpoint.",
      "Skipping proceeds normally, retrying never double-counts and the client contains no ingestion secret.",
    ),
    motion === "plg_viral_loop"
      ? step(
          3,
          "Measure sharing",
          "Add a share card and referral link. Deduplicate invite credits and report viral_referral_event after acceptance.",
          "Exactly one credit is recorded for the initial referral.",
        )
      : motion === "programmatic_seo_geo"
        ? step(
            3,
            "Publish comparisons",
            "Prepare grounded alternative pages with canonical URLs, structured metadata and a public llms.txt index.",
            "Each indexed page links to independently verifiable evidence.",
          )
        : step(
            3,
            "Verify the conversion report",
            "Reconcile measured visits, activations and paid conversions with the campaign report, excluding bots and duplicate assets.",
            "A repeated event leaves the reported acquisition cost unchanged.",
          ),
  ];
}

export const growthPrompt =
  "Plan a growth experiment scoped to the reviewed engineering steps. Include an attribution test from first visit through payment, a holdout and a rollback. Do not contact customers, publish content or spend funds.";
