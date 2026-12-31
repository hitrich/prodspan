import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { withWorkspace, type PoolClient } from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import {
  classifyTractionFailure,
  rankPivotPaths,
  experiments,
  smokeDuration,
  smokeTargets,
  smokeVerdict,
  validateSmokeActuals,
  PIVOT_PATHS,
  type PivotAnalysis,
  type PivotSnapshot,
  type PivotPath,
} from "@prodspan/idea-gtm/pivot";
import { auth } from "./auth";
import { auditIn, problem, found, idOf, requireRole, uuid } from "./http";
import { persist } from "./entities";
import { readPull } from "./pivot-read";

const status = z.enum(["draft", "testing_smoke", "committed", "abandoned"]);
const count = z.number().int().min(0).max(1_000_000_000);
const pct = z.number().min(0).max(100);
const supplement = z
  .object({
    weeklySignups: count,
    activatedUsers90d: count,
    landingToSignupPct: pct,
    signupToAhaPct: pct,
    onboardingDropoffPct: pct,
    d30RetentionPct: pct,
    m3CohortSize: count.positive(),
    m3CohortRetentionPct: pct,
    aiGrossMarginPct: z.number().min(-10000).max(100),
    cacPaybackMonths: z.number().min(0).max(1200),
    competitorChurnSharePct: pct,
  })
  .partial()
  .strict();
const create = z.object({ surface_id: uuid, measurements: supplement.default({}) }).strict();
const patch = z
  .object({
    status: status.optional(),
    path: z.enum(PIVOT_PATHS).optional(),
    actuals: z.record(count).optional(),
    human_decision: z.string().trim().min(20).max(2000).optional(),
    updated_at: z.string().datetime().optional(),
  })
  .strict();

async function surfaceFor(db: PoolClient, p: Principal, id: string) {
  return found(
    (
      await db.query<{ id: string; name: string }>(
        `SELECT id,name FROM product_surfaces
    WHERE id=$1 AND deleted_at IS NULL AND ($2::uuid[] IS NULL OR id=ANY($2::uuid[]))`,
        [id, p.surface_allowlist],
      )
    ).rows[0],
  );
}

async function inspect(db: PoolClient, p: Principal, input: z.infer<typeof create>) {
  const surface = await surfaceFor(db, p, input.surface_id);
  const data = await readPull(db, p.workspace_id, surface.id, p.surface_allowlist);
  const supplied = Object.keys(input.measurements) as (keyof typeof input.measurements)[];
  for (const key of supplied) {
    if (data.snapshot[key] != null)
      problem(409, "Telemetry became available. Refresh the measured values before continuing.");
  }
  const snapshot = { ...data.snapshot, ...input.measurements };
  if (input.measurements.m3CohortRetentionPct != null && !snapshot.m3CohortSize)
    problem(422, "Enter the number of eligible accounts for month three.");
  const evidence: PivotSnapshot = {
    ...data,
    snapshot,
    supplied,
    source: supplied.length ? "supplemented" : "telemetry",
    directive: classifyTractionFailure(snapshot),
  };
  return { surface, evidence };
}

async function createBet(db: PoolClient, p: Principal, row: PivotAnalysis, path: PivotPath, reason?: string) {
  if (p.agent_id || p.api_key_id)
    problem(403, "A workspace member must confirm this decision.", "HUMAN_REQUIRED");
  const surface = await surfaceFor(db, p, found(row.surface_id));
  const test = row.hidden_pull_evidence_json.smoke_test;
  const complete =
    row.status === "testing_smoke" &&
    test?.path === path &&
    test.logged_at &&
    row.smoke_test_started_at &&
    row.smoke_test_deadline_at &&
    Date.parse(row.smoke_test_deadline_at) - Date.parse(row.smoke_test_started_at) >= smokeDuration &&
    Date.parse(row.smoke_test_deadline_at) <= Date.now() &&
    smokeVerdict(path, test.actuals) === "pass";
  if (!complete && !reason)
    problem(
      422,
      "Finish a passing 14-day test or record a human decision explaining the exception.",
      "PIVOT_SMOKE_REQUIRED",
    );
  const plan = experiments[path];
  const title = surface.name + " · " + plan.title;
  const totals = test?.logged_at
    ? smokeTargets(test.path, test.actuals)
        .map(({ key, label, target }) => "- " + label + " · " + test.actuals[key] + " / " + target)
        .join("\n")
    : "No totals recorded.";
  const bet = await persist(db, p, "strategic_bet", null, {
    surface_id: surface.id,
    title,
    status: "draft",
    summary: plan.method,
    owner_user_id: p.user_id,
    hypothesis: { statement: plan.pass, kill_criteria: plan.kill },
    opportunity_cost: { explicit_non_goals: ["No implementation before the bet completes risk review."] },
  });
  const decision = await persist(db, p, "decision_log", null, {
    surface_id: surface.id,
    title,
    bet_id: bet.id,
    doc_type: "PDR",
    status: "accepted",
    context_markdown: row.title + "\n\nAnalysis " + row.id + "\n\nRecorded totals and targets\n\n" + totals,
    decision_markdown: reason ? "Human override\n\n" + reason : "Passed the 14-day test. " + plan.pass,
    consequences_markdown: "Created " + bet.bet_code + " for review. " + plan.kill,
  });
  row.hidden_pull_evidence_json.decision_id = String(decision.id);
  return String(bet.id);
}

export function pivotRoutes(app: FastifyInstance) {
  app.get("/v1/pivot/analyses", async (r) => {
    const p = auth(r, "strategy:read");
    const q = z
      .object({ surface_id: uuid.optional(), analysis_id: uuid.optional(), status: status.optional() })
      .parse(r.query);
    return withWorkspace(p.workspace_id, async (db) => {
      const surfaces = (
        await db.query(
          `SELECT id,name FROM product_surfaces WHERE deleted_at IS NULL
        AND ($1::uuid[] IS NULL OR id=ANY($1::uuid[])) ORDER BY name,id`,
          [p.surface_allowlist],
        )
      ).rows;
      const items = (
        await db.query<PivotAnalysis>(
          `SELECT a.*,b.id AS blueprint_id,b.product_weight_pct FROM pivot_analyses a
        JOIN product_surfaces s ON s.id=a.surface_id AND s.deleted_at IS NULL
        LEFT JOIN LATERAL (SELECT id,product_weight_pct FROM gtm_launch_blueprints
          WHERE target_entity_type='pivot_analysis' AND target_entity_id=a.id
          AND deleted_at IS NULL AND status!='archived'
          ORDER BY updated_at DESC,id LIMIT 1) b ON true
        WHERE a.deleted_at IS NULL AND ($1::uuid IS NULL OR a.surface_id=$1) AND ($2::text IS NULL OR a.status::text=$2)
        AND ($3::uuid[] IS NULL OR a.surface_id=ANY($3::uuid[]))
        ORDER BY (a.id=$4::uuid) DESC,a.created_at DESC,a.id DESC LIMIT 100`,
          [q.surface_id, q.status, p.surface_allowlist, q.analysis_id],
        )
      ).rows;
      // Hydrate excerpts only while the original redacted source is still available.
      const refs = items.flatMap((item) =>
        item.hidden_pull_evidence_json.source === "demo"
          ? []
          : item.hidden_pull_evidence_json.workarounds.map((w) => w.sourceId),
      );
      if (refs.length) {
        const excerpts = (
          await db.query(
            `SELECT DISTINCT ON(surface_id,source_id) surface_id,source_id,left(content_redacted,280) AS text
          FROM feedback_embeddings WHERE source_id=ANY($1::uuid[]) AND surface_id=ANY($2::uuid[])
          ORDER BY surface_id,source_id,chunk_index`,
            [refs, surfaces.map((s) => s.id)],
          )
        ).rows;
        const lookup = new Map(excerpts.map((e) => [e.surface_id + ":" + e.source_id, e.text]));
        for (const row of items) {
          const e = row.hidden_pull_evidence_json;
          if (e.source === "demo") continue;
          e.workarounds = e.workarounds.flatMap((w) => {
            const text = lookup.get(row.surface_id + ":" + w.sourceId);
            return text ? [{ ...w, text }] : [];
          });
        }
      }
      return { items, surfaces };
    });
  });
  app.get("/v1/pivot/telemetry", async (r) => {
    const p = auth(r, "strategy:read");
    const { surface_id } = z.object({ surface_id: uuid }).parse(r.query);
    return withWorkspace(
      p.workspace_id,
      async (db) => (await inspect(db, p, { surface_id, measurements: {} })).evidence,
    );
  });
  app.post("/v1/pivot/analyses", async (r, reply) => {
    const p = auth(r, "ai:invoke", true);
    requireRole(p, "product_lead");
    const input = create.parse(r.body);
    const item = await withWorkspace(p.workspace_id, async (db) => {
      const { surface, evidence } = await inspect(db, p, input);
      const { diagnosis, recommended_path } = evidence.directive;
      if (!diagnosis || !recommended_path)
        problem(422, evidence.directive.primaryDirective, "PIVOT_INCONCLUSIVE");
      const options = rankPivotPaths(evidence.snapshot, evidence);
      const stored = {
        ...evidence,
        workarounds: evidence.workarounds.map(({ kind, sourceId }) => ({ kind, sourceId })),
      };
      const result = found(
        (
          await db.query<PivotAnalysis>(
            `INSERT INTO pivot_analyses
        (workspace_id,surface_id,title,traction_diagnosis,hidden_pull_evidence_json,pivot_options_json,recommended_path,created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
            [
              p.workspace_id,
              surface.id,
              surface.name + " · Traction review",
              diagnosis,
              stored,
              JSON.stringify(options),
              recommended_path,
              p.user_id,
            ],
          )
        ).rows[0],
      );
      await auditIn(db, p, "pivot_analysis.created", "pivot_analysis", result.id, {
        diagnosis,
        source: evidence.source,
        supplied: evidence.supplied,
      });
      return { ...result, hidden_pull_evidence_json: evidence };
    });
    reply.code(201);
    return item;
  });
  app.patch("/v1/pivot/analyses/:id", async (r) => {
    const p = auth(r, "admin:write", true);
    requireRole(p, "product_lead");
    const id = idOf(r),
      input = patch.parse(r.body);
    return withWorkspace(p.workspace_id, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [p.workspace_id]);
      const row = found(
        (
          await db.query<PivotAnalysis>(
            `SELECT * FROM pivot_analyses
        WHERE id=$1 AND deleted_at IS NULL AND ($2::uuid[] IS NULL OR surface_id=ANY($2::uuid[])) FOR UPDATE`,
            [id, p.surface_allowlist],
          )
        ).rows[0],
      );
      if (input.updated_at && Date.parse(input.updated_at) !== new Date(row.updated_at).getTime())
        problem(409, "Another reviewer changed this test. Refresh before editing.", "PIVOT_UPDATED");
      if (row.status === "committed" || row.status === "abandoned")
        problem(409, "This review is already closed.");
      const evidence = row.hidden_pull_evidence_json;
      const test = evidence.smoke_test;
      if (test && input.path && input.path !== test.path)
        problem(409, "The selected path is locked for this test.");
      if (input.human_decision && input.status !== "committed")
        problem(422, "A decision must accompany a commitment.");
      if (input.status === "committed") {
        if (input.actuals) problem(422, "Record the results before committing.");
        const path = input.path ?? test?.path ?? row.recommended_path;
        row.committed_bet_id = await createBet(db, p, row, path, input.human_decision);
        row.recommended_path = path;
        row.status = "committed";
      } else if (input.status === "abandoned" && !input.actuals) {
        row.status = "abandoned";
      } else if (input.status === "testing_smoke" && row.status === "draft" && !input.actuals) {
        const start = Date.now();
        row.smoke_test_started_at = new Date(start).toISOString();
        row.smoke_test_deadline_at = new Date(start + smokeDuration).toISOString();
        row.status = "testing_smoke";
        evidence.smoke_test = { path: input.path ?? row.recommended_path, actuals: {} };
      } else if (
        test &&
        row.status === "testing_smoke" &&
        input.actuals &&
        (!input.status || input.status === "testing_smoke")
      ) {
        const error = validateSmokeActuals(test.path, input.actuals);
        if (error || smokeVerdict(test.path, input.actuals) === "incomplete")
          problem(422, error ?? "Enter all test totals.");
        test.actuals = input.actuals;
        test.logged_at = new Date().toISOString();
      } else problem(409, "Start one test before recording results. Its path and deadline cannot change.");
      const saved = found(
        (
          await db.query<PivotAnalysis>(
            `UPDATE pivot_analyses SET status=$2,hidden_pull_evidence_json=$3,
        smoke_test_started_at=$4,smoke_test_deadline_at=$5,committed_bet_id=$6,recommended_path=$7,updated_at=clock_timestamp()
        WHERE id=$1 RETURNING *`,
            [
              id,
              row.status,
              evidence,
              row.smoke_test_started_at,
              row.smoke_test_deadline_at,
              row.committed_bet_id,
              row.recommended_path,
            ],
          )
        ).rows[0],
      );
      await auditIn(db, p, "pivot_analysis.updated", "pivot_analysis", id, {
        status: row.status,
        path: test?.path ?? row.recommended_path,
        actuals: input.actuals,
        committed_bet_id: row.committed_bet_id,
        decision_id: evidence.decision_id,
        override: !!input.human_decision,
      });
      return saved;
    });
  });
}
