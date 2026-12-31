import { withWorkspace } from "@prodspan/db";
import {
  HELMER_POWER_TYPES,
  MARKET_OPPORTUNITY_STATUSES,
  runAntiGenericUnicornGate,
  type UnicornCandidateInput,
} from "@prodspan/idea-gtm/radar";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { auth } from "./auth";
import { persist } from "./entities";
import {
  auditIn,
  body,
  query,
  requireRole,
  problem,
  found,
  idOf,
  uuid,
  limit,
  cursorOf,
  decodeCursor,
} from "./http";
import { createBlueprint } from "./launch";
import { parseCitations, radarMining } from "./radar-mine";
import { writeOpportunity } from "./radar-write";

const note = z.string().trim().max(2400).default("");
const score = z.coerce.number().int().min(0).max(100).default(0);
const candidate = z.object({
  title: z.string().trim().min(1).max(240),
  category: z.string().trim().min(1).max(120),
  persona: z.string().trim().max(160).optional(),
  companySize: z.string().trim().max(100).optional(),
  problemStatement: note,
  proposedSolution: note,
  whyNowCatalyst: note,
  whyNowHasDatedStructuralEvent: z.boolean().default(false),
  catalystDate: z.string().date().optional(),
  asymmetricWedge: note,
  incumbentCannibalizationProof: note,
  helmerPowerType: z.enum(HELMER_POWER_TYPES).nullish().default(null),
  greenwaldBarrier: z
    .enum([
      "supply_side_cost_advantage",
      "demand_side_captivity",
      "economies_of_scale",
      "regulatory_or_platform_lock",
      "none",
    ])
    .default("none"),
  buyerBudgetLine: note,
  estimatedAcvUsd: z.number().min(0).max(1e9).default(0),
  addressableAccountsCount: z.number().int().min(0).max(1e10).default(0),
  expansionMultiplierNrr: z.number().min(0).max(100).default(1),
  grossMarginEstimatePct: z.number().min(-100).max(100).default(0),
  painCitations: z.array(z.unknown()).max(100).default([]),
  categorySaturationLevel: z
    .enum(["blue_ocean", "fragmented_legacy", "crowded_vc", "hyper_commoditized"])
    .default("fragmented_legacy"),
  requiresEnterpriseFieldSalesForFirst100: z.boolean().default(false),
  hasOrganicVisualOrShareableOutput: z.boolean().default(false),
  hasReachableNicheCommunities: z.boolean().default(false),
  estimatedCacPaybackMonths: z.number().min(0).max(1200).default(12),
  singlePlatformDependencyRisk: z.boolean().default(false),
  status: z.enum(["shortlisted", "rejected_generic", "mined"]).optional(),
});
const cols = `id, title, slug, category, status, why_now_catalyst, asymmetric_wedge, buyer_budget_line, helmer_power_type,
icp_profile_json, pain_evidence_count, genericity_rejection_score, rejection_audit_json,
unicorn_ceiling_score, distribution_feasibility_score, product_weight_pct, distribution_weight_pct, promoted_bet_id, created_at`;

export function radarRoutes(app: FastifyInstance) {
  radarMining(app);
  app.get("/v1/radar/opportunities", async (r, reply) => {
    const p = auth(r, "strategy:read"),
      q = query(r);
    const filter = z
      .object({
        status: z.enum(MARKET_OPPORTUNITY_STATUSES).default("shortlisted"),
        min_ceiling: score,
        min_dist_feasibility: score,
        helmer_power: z.enum(HELMER_POWER_TYPES).optional(),
        q: z.string().trim().max(120).optional(),
        sort: z.enum(["ceiling", "distribution", "evidence", "genericity"]).default("ceiling"),
      })
      .parse(q);
    const field = {
      ceiling: "unicorn_ceiling_score",
      distribution: "distribution_feasibility_score",
      evidence: "pain_evidence_count",
      genericity: "genericity_rejection_score",
    }[filter.sort];
    const cursor = decodeCursor(q.cursor);
    const take = limit(q.limit);
    return withWorkspace(p.workspace_id, async (db) => {
      const { rows } = await db.query(
        `SELECT * FROM (SELECT ${cols}, evidence_citations_json->0 AS first_report, count(*) OVER()::integer AS total
     FROM market_opportunities WHERE workspace_id=$1 AND status=$2 AND deleted_at IS NULL
     AND unicorn_ceiling_score >= $3 AND distribution_feasibility_score >= $4
     AND ($5::text IS NULL OR helmer_power_type::text=$5)
     AND ($6::text IS NULL OR position(lower($6) in lower(title || ' ' || category || ' ' || asymmetric_wedge || ' ' || coalesce(icp_profile_json->>'persona',''))) > 0)) AS ranked
     WHERE ($7::int IS NULL OR (${field},id)<($7::int,$8::uuid)) ORDER BY ${field} DESC,id DESC LIMIT $9`,
        [
          p.workspace_id,
          filter.status,
          filter.min_ceiling,
          filter.min_dist_feasibility,
          filter.helmer_power,
          filter.q,
          cursor ? z.number().int().nonnegative().parse(cursor[0]) : null,
          cursor?.[1],
          take + 1,
        ],
      );
      reply.header("X-Total-Count", rows[0]?.total ?? 0);
      if (rows.length > take)
        reply.header("X-Next-Cursor", cursorOf([rows[take - 1][field], rows[take - 1].id]));
      return rows.slice(0, take);
    });
  });
  app.get("/v1/radar/opportunities/:id", async (r) => {
    const p = auth(r, "strategy:read"),
      id = idOf(r);
    return withWorkspace(p.workspace_id, async (db) =>
      found(
        (
          await db.query(
            `SELECT ${cols},evidence_citations_json FROM market_opportunities WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`,
            [p.workspace_id, id],
          )
        ).rows[0],
      ),
    );
  });
  app.post("/v1/radar/opportunities", async (r, reply) => {
    const actor = auth(r, "admin:write", true);
    requireRole(actor, "product_lead");
    const values = body(r);
    const camel = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()), v]),
    );
    const { painCitations, persona, companySize, status, ...fields } = candidate.parse({
      ...camel,
      painCitations: camel.painCitations ?? camel.evidenceCitationsJson,
    });
    const citations = await parseCitations(actor.workspace_id, painCitations);
    fields.whyNowHasDatedStructuralEvent = !!fields.catalystDate;
    const input: UnicornCandidateInput = { ...fields, painCitations: citations };
    const result = await withWorkspace(actor.workspace_id, async (db) => {
      const record = await writeOpportunity(db, actor.workspace_id, actor.user_id, input, {
        persona,
        companySize,
      });
      await auditIn(db, actor, "radar.review", "market_opportunity", record.id, {
        status: record.status,
        score: record.rejection_audit_json.genericityRejectionScore,
      });
      return record;
    });
    if (status === "shortlisted" && !result.rejection_audit_json.passed)
      problem(
        422,
        "This opportunity failed review. Open its rejection audit for the evidence requirements.",
        "ANTI_SLOP_GATE_REJECTED",
        result,
      );
    reply.code(201);
    return result;
  });
  app.post("/v1/radar/opportunities/:id/promote", async (r, reply) => {
    const actor = auth(r, "admin:write", true);
    requireRole(actor, "product_lead");
    const id = idOf(r),
      surface = uuid.nullish().parse(body(r).surface_id);
    return withWorkspace(actor.workspace_id, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [actor.workspace_id]);
      const row = found(
        (
          await db.query(
            "SELECT * FROM market_opportunities WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE",
            [actor.workspace_id, id],
          )
        ).rows[0],
      );
      if (row.promoted_bet_id || row.status === "promoted_to_bet")
        problem(409, "A bet already exists for this opportunity.", "ALREADY_PROMOTED");
      const profile = row.icp_profile_json;
      const review =
        profile.candidate &&
        runAntiGenericUnicornGate({
          ...profile.candidate,
          title: row.title,
          category: row.category,
          whyNowCatalyst: row.why_now_catalyst,
          asymmetricWedge: row.asymmetric_wedge,
          helmerPowerType: row.helmer_power_type,
          buyerBudgetLine: row.buyer_budget_line,
          painCitations: row.evidence_citations_json,
        });
      if (
        row.status !== "shortlisted" ||
        row.pain_evidence_count < 5 ||
        row.genericity_rejection_score >= 40 ||
        !review?.passed
      )
        problem(
          422,
          "Review current evidence before creating a bet.",
          "ANTI_SLOP_GATE_REJECTED",
          review?.rejectionReasons,
        );
      const bet = await persist(db, actor, "strategic_bet", null, {
        title: row.title,
        summary: row.asymmetric_wedge,
        status: "draft",
        surface_id: surface ?? null,
        owner_user_id: actor.user_id,
        hypothesis: {
          statement: profile.candidate.proposedSolution || row.asymmetric_wedge,
          target_segment: profile.persona,
          market_opportunity_id: row.id,
          expected_behavior_change: row.asymmetric_wedge,
        },
      });
      const plan = await createBlueprint(db, actor, {
        target_entity_type: "strategic_bet",
        target_entity_id: bet.id,
        title: row.title,
        category: row.category,
        arpu_monthly_usd:
          profile.candidate.estimatedAcvUsd > 0
            ? Math.round((profile.candidate.estimatedAcvUsd / 12) * 100) / 100
            : undefined,
        gross_margin_pct: Math.max(0, profile.candidate.grossMarginEstimatePct),
        category_saturation_level: profile.candidate.categorySaturationLevel,
        shareable_output: profile.candidate.hasOrganicVisualOrShareableOutput,
      });
      await db.query(
        "UPDATE market_opportunities SET status='promoted_to_bet',promoted_bet_id=$2,updated_at=now() WHERE id=$1",
        [row.id, bet.id],
      );
      await auditIn(db, actor, "radar.promote", "market_opportunity", id, {
        bet_id: bet.id,
        blueprint_id: plan.id,
      });
      reply.code(201);
      return { id, status: "promoted_to_bet", bet_id: bet.id, blueprint_id: plan.id };
    });
  });
}
