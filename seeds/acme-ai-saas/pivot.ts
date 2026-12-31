import type { Client } from "../../packages/db/src/management.ts";
import {
  classifyTractionFailure,
  rankPivotPaths,
  smokeDuration,
  type PivotSnapshot,
} from "../../packages/idea-gtm/src/pivot.ts";
import { id, ago } from "./catalog.ts";

// A labelled, historical pilot in the demo tenant, separate from the current
// streaming dataset. Re-running the diagnosis always uses live measurements.
export async function seedPivot(db: Client, workspaceId: string, surfaceId: string, userId: string) {
  const cohorts = [
    { segment: "Implementation partners", accounts: 14, retained: 12 },
    { segment: "In-house operations", accounts: 11, retained: 4 },
    { segment: "Independent teams", accounts: 12, retained: 4 },
  ].map((c) => ({ ...c, m3: (100 * c.retained) / c.accounts }));
  const eligible = cohorts.reduce((n, c) => n + c.accounts, 0);
  const snapshot = {
    weeklyUniqueVisitors: 182,
    weeklySignups: 14,
    activatedUsers90d: 38,
    activeCohortN: 38,
    landingToSignupPct: (100 * 14) / 182,
    signupToAhaPct: (100 * 8) / 14,
    m3CohortRetentionPct: (100 * cohorts.reduce((n, c) => n + c.retained, 0)) / eligible,
    m3CohortSize: eligible,
    powerSubcohortSize: cohorts[0]!.accounts,
    powerSubcohortM3RetentionPct: cohorts[0]!.m3,
    aiGrossMarginPct: 71,
    verifiedIcpThreatDiffCount: 0,
  };
  const started = ago(5);
  const evidence: PivotSnapshot = {
    source: "demo",
    snapshot,
    directive: classifyTractionFailure(snapshot),
    cohorts,
    medianM3: cohorts[1]!.m3,
    workarounds: [
      {
        kind: "demo",
        sourceId: "pilot-feedback-1",
        text: "I export to CSV and reuse the setup checklist for every client we onboard.",
      },
      {
        kind: "demo",
        sourceId: "pilot-feedback-2",
        text: "We use this just for client handoffs. Our spreadsheet tracks which teams are ready.",
      },
    ],
    intersections: [],
    smoke_test: {
      path: "pricing_distribution_pivot",
      actuals: { stars: 168, installs: 43, inquiries: 2 },
      logged_at: ago(1),
    },
  };
  await db.query(
    `INSERT INTO pivot_analyses
    (id,workspace_id,surface_id,title,traction_diagnosis,hidden_pull_evidence_json,pivot_options_json,recommended_path,
     created_by,status,smoke_test_started_at,smoke_test_deadline_at,created_at,updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'testing_smoke',$10,$11,$12,$13)`,
    [
      id(904002),
      workspaceId,
      surfaceId,
      "Onboarding · Partner pilot",
      evidence.directive.diagnosis,
      evidence,
      JSON.stringify(rankPivotPaths(snapshot, evidence)),
      evidence.directive.recommended_path,
      userId,
      started,
      new Date(Date.parse(started) + smokeDuration),
      ago(6),
      ago(1),
    ],
  );
}
