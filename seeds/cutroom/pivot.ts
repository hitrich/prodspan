import { strict as assert } from "node:assert";
import { readPull } from "../../apps/api/src/pivot-read.ts";
import type { Client } from "../../packages/db/src/management.ts";
import {
  classifyTractionFailure,
  rankPivotPaths,
  smokeDuration,
  type PivotSnapshot,
} from "@prodspan/idea-gtm/pivot";
import { ago, json } from "../fixture.ts";
import { id, insert, owner, retention, workspace } from "./catalog.ts";
import { sprint, totals } from "./launch.ts";

export async function pivot(db: Client) {
  // The API uses tenant policies for source lookup. Apply the same policy
  // inside the bootstrap transaction before deriving a snapshot.
  await db.query("SET LOCAL ROLE prodspan_app");
  await db.query("SELECT set_config('app.current_workspace_id', $1, true)", [workspace]);
  const pull = await readPull(db, workspace, id(11));
  await db.query("RESET ROLE");
  const { snapshot } = pull;
  const directive = classifyTractionFailure(snapshot);
  assert.equal(snapshot.weeklyUniqueVisitors, totals("visits"));
  assert.equal(snapshot.weeklySignups, totals("signups"));
  assert.equal(snapshot.signupToAhaPct, (100 * totals("exports")) / totals("signups"));
  assert.equal(snapshot.m3CohortRetentionPct, retention);
  assert.equal(directive.diagnosis, "broken_usability");
  assert.equal(directive.recommended_path, "wedge_workflow_pivot");
  assert.ok(
    pull.workarounds.length >= 2 && pull.intersections.length > 0,
    "Expected linked quotes and related ideas",
  );
  const evidence: PivotSnapshot = {
    ...pull,
    source: "demo",
    directive,
    smoke_test: {
      path: "wedge_workflow_pivot",
      logged_at: ago(0.01),
      actuals: { views: sprint.views, visits: sprint.visits, signups: sprint.signups, orders: sprint.paid },
    },
  };
  const methods = {
    wedge_workflow_pivot:
      "Give podcast editors a finished vertical preview first. Compare 15 manual edits and collect $29 preorders from the founder demos.",
    icp_pivot: "Offer 50 podcast agencies a paid pilot for managing multiple shows with one approval queue.",
    pricing_distribution_pivot:
      "Publish the local caption checker with a paid review add-on for studios. Share it in editing automation communities.",
  };
  const started = ago(7);
  await insert(db, "pivot_analyses", {
    id: id(4001),
    surface_id: id(11),
    title: "Cutroom AI · First export",
    traction_diagnosis: directive.diagnosis,
    hidden_pull_evidence_json: evidence,
    pivot_options_json: json(
      rankPivotPaths(snapshot, evidence).map((option) => ({ ...option, method: methods[option.path] })),
    ),
    recommended_path: directive.recommended_path,
    created_by: owner,
    status: "testing_smoke",
    smoke_test_started_at: started,
    smoke_test_deadline_at: new Date(Date.parse(started) + smokeDuration),
    created_at: ago(7),
    updated_at: ago(0.01),
  });
  console.info("Pivot", directive.diagnosis, snapshot.signupToAhaPct + "% exported", pull.cohorts);
}
