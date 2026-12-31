import { expect, it } from "vitest";
import { nextPlanStep, planSteps, readableSources } from "./playbook-model";

it("keeps named sources and working links while dropping private citation tokens", () => {
  const issue = "01950000-0000-7000-8000-000000000101";
  const safePath = (path: string) => path.startsWith("/issues/");
  const sources = readableSources(
    {
      ev_sig_aaaaaaaa: { sourceKind: "clustered_issue", sourceId: issue, excerpt: "Export stalls at 92%" },
      ev_sig_bbbbbbbb: {
        source_kind: "clustered_issue",
        source_uri: "/issues/" + issue,
        excerpt: "Export stalls at 92%",
        verification_status: "stale",
      },
      ev_mkt_cccccccc: "ev_mkt_cccccccc",
      ev_calc_dddddddd: { citationId: "ev_calc_dddddddd" },
      ev_sig_eeeeeeee: { excerpt: "Discarded", verificationStatus: "unverified_stripped" },
    },
    safePath,
  );
  expect(sources).toEqual([
    { heading: "Reported issue", text: "Export stalls at 92%", href: "/issues/" + issue, stale: true },
  ]);
  expect(readableSources([{ sourceUri: "//outside.example", label: "Feedback" }], safePath)[0]?.href).toBe(
    "",
  );
  expect(readableSources(["ev_calc_aabbcc00", issue], safePath)).toEqual([]);
});

it("shows one readable link for reports that all open the same idea", () => {
  const shared = { sourceKind: "market_opportunity", sourceUri: "/radar?opportunityId=example" };
  const grouped = readableSources(
    [
      { ...shared, excerpt: "I adjust every crop by hand.", verificationStatus: "stale" },
      {
        ...shared,
        excerpt: "Keep the host in frame · shortlisted · venture_scale_unicorn",
        epistemicClass: "deterministic_computation",
      },
      { ...shared, excerpt: "My team uses two editors." },
    ],
    (path) => path.startsWith("/radar?"),
  );
  expect(grouped).toEqual([
    {
      heading: "Idea and buyer reports",
      href: shared.sourceUri,
      text: "Keep the host in frame",
      stale: true,
    },
  ]);
});

it("uses the same checklist keys when a saved plan and its live card describe the same step", () => {
  const saved = {
    role_instructions_json: {
      pm_cpo: [
        {
          title: "Replay the export",
          concrete_action: "Check the final frame [[ev_sig_aaaaaaaa]]",
          done_criteria: "The video downloads.",
        },
      ],
    },
  };
  const live = {
    roleInstructions: {
      pm_cpo: [
        {
          title: "Replay the export",
          concreteAction: "Check the final frame",
          doneCriteria: "The video downloads.",
        },
      ],
    },
  };
  expect(planSteps(saved)).toEqual(planSteps(live));
  expect(planSteps(saved)[0]?.code).toBe("pm_cpo0");
});

it("follows unfinished work across roles and prioritizes growth for launch plans", () => {
  const book = {
    roleInstructions: {
      pm_cpo: ["Confirm the problem"],
      product_engineer: ["Fix exports"],
      gtm_growth: ["Tell customers"],
    },
  };
  expect(nextPlanStep(book, ["pm_cpo0"])?.group).toBe("product_engineer");
  expect(nextPlanStep(book, ["pm_cpo0", "product_engineer0"])?.group).toBe("gtm_growth");
  expect(nextPlanStep({ ...book, targetEntityType: "gtm_launch_blueprint" }, [])?.group).toBe("gtm_growth");
  expect(nextPlanStep(book, ["pm_cpo0", "product_engineer0", "gtm_growth0"])).toBeUndefined();
});
